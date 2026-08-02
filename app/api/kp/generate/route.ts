import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireRole } from '@/lib/auth/server';
import { llmApiError } from '@/lib/server/llm-error-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { callLLM } from '@/lib/ai/llm';
import { extractJson } from '@/lib/ai/extract-json';
import { zodRetryValidate } from '@/lib/ai/schema-retry';
import { buildPrompt } from '@/lib/prompts';
import { knowledgePointSchema, KP_ID_PATTERN } from '@/lib/kp/schema';
import type { ExplanationBlock, TeacherNotes } from '@/lib/kp/types';
import { knowledgePointExists } from '@/lib/kp/store';
import { generateLectureDecks } from '@/lib/lecture/generation/pipeline';

const log = createLogger('KpGenerate');

function flattenExplanation(blocks: ExplanationBlock[]): string {
  return blocks
    .map((b) => {
      if (b.kind === 'prose') return b.markdown;
      if (b.kind === 'example') return `【示例：${b.title}】\n${b.markdown}`;
      const label = b.tone === 'warning' ? '易错提醒' : b.tone === 'misconception' ? '常见误区' : '提示';
      return `【${label}】${b.markdown}`;
    })
    .join('\n\n');
}

function flattenMisconceptions(misconceptions: TeacherNotes['misconceptions']): string {
  return misconceptions
    .map((m, i) => `${i + 1}. 误区：${m.statement}\n   为什么错：${m.whyWrong}\n   如何纠正：${m.correction}`)
    .join('\n');
}

function flattenSuggestions(suggestions: string[]): string {
  return suggestions.map((s, i) => `${i + 1}. ${s}`).join('\n');
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The prompt asks the model for a kebab-case English slug translated from
 * the topic — that translation is something an LLM does well and a plain
 * regex cannot do at all for a non-ASCII (e.g. Chinese) topic. Prefer the
 * model's own id when it's valid; slugify(topic) only works for already-
 * ASCII topics and is a fallback, not the primary path.
 */
function resolveId(topic: string, modelProposedId: unknown): string {
  if (typeof modelProposedId === 'string' && KP_ID_PATTERN.test(modelProposedId)) {
    return modelProposedId;
  }
  const fromTopic = slugify(topic);
  if (KP_ID_PATTERN.test(fromTopic)) return fromTopic;
  return `kp-${Date.now()}`;
}

/**
 * The model or slugify(topic) can each legitimately produce the same id
 * twice — the teacher regenerating the same topic, or two different topics
 * translating to the same slug. /api/kp/publish now does a real INSERT for
 * new content (see createKnowledgePoint), so an unresolved collision would
 * surface as a 409 the teacher can't fix mid-edit; disambiguating here,
 * before a single LLM token is spent on the rest of the pipeline, is cheaper
 * and gives the teacher a chance to notice and rename before publishing.
 */
async function resolveFreeId(baseId: string): Promise<{ id: string; renamed: boolean }> {
  if (!(await knowledgePointExists(baseId))) return { id: baseId, renamed: false };
  for (let n = 2; n <= 20; n++) {
    const candidate = `${baseId}-${n}`;
    if (KP_ID_PATTERN.test(candidate) && !(await knowledgePointExists(candidate))) {
      return { id: candidate, renamed: true };
    }
  }
  return { id: `${baseId}-${Date.now()}`, renamed: true };
}

export async function POST(req: NextRequest) {
  // Second line of defence behind the middleware's prefix gate. These two
  // routes are the ones that spend real money and overwrite published
  // content, so they should not be the only ones relying on a single string
  // match in one file — the lower-value roster and export routes already
  // re-check, which had the protection exactly inverted.
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');

  try {
    const body = await req.json();
    const { topic, module, difficultyHint } = body as {
      topic?: string;
      module?: string;
      difficultyHint?: string;
    };

    if (!topic || !topic.trim()) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'topic is required');
    }

    let languageModel;
    try {
      const resolved = await resolveModelFromRequest(req, body, 'kp-author');
      languageModel = resolved.model;
    } catch (error) {
      return apiError('INVALID_REQUEST', 401, error instanceof Error ? error.message : String(error));
    }

    const prompt = buildPrompt('kp-author', { topic, module, difficultyHint });
    if (!prompt) {
      return apiError('INTERNAL_ERROR', 500, 'Failed to load the kp-author prompt template');
    }

    const { text } = await callLLM(
      {
        model: languageModel,
        system: prompt.system,
        prompt: prompt.user,
        // A full knowledge point (explanation + diagram + concept check +
        // exercise + teacher notes) is a lot of structured output. Generous
        // on purpose: for mandatory-thinking models (e.g. Kimi K3, which
        // cannot disable thinking) reasoning tokens count against this same
        // budget, and a too-small limit truncates before any JSON is ever
        // emitted, producing an empty response.
        maxOutputTokens: 16000,
      },
      'kp-author',
      {
        retries: 1,
        // Mirrors the schemaVersion/status/id forcing done below on the real
        // parse — studentLecture/teacherLecture aren't part of kp-author's
        // own output (they default to empty decks in the schema; a later
        // pipeline stage fills them in) and a malformed id isn't worth a
        // retry, since resolveId() already falls back to slugify(topic) or a
        // timestamp for that downstream of this check.
        validate: zodRetryValidate(knowledgePointSchema, {
          patch: (parsed) => ({
            ...(parsed as Record<string, unknown>),
            schemaVersion: 1,
            status: 'draft',
            id: 'retry-placeholder',
          }),
        }),
      },
      // Best-effort disable — honored by toggleable models; on
      // non-toggleable ones (Kimi K3) the provider still applies it as a
      // budget hint rather than a true off-switch, which is why the output
      // budget above is generous rather than relying on this alone.
      { mode: 'disabled', enabled: false },
    );

    let parsed: unknown;
    try {
      parsed = extractJson(text);
    } catch (error) {
      log.warn('Failed to parse kp-author JSON output', error);
      return apiError('PARSE_FAILED', 502, 'Model did not return valid JSON', String(error));
    }

    // Force the fields that are this route's contract, not the model's
    // choice: a fresh draft is always schemaVersion 1 and never
    // pre-published. The id prefers the model's own translated slug (see
    // resolveId) and only falls back to a mechanical slugify/timestamp when
    // that's missing or invalid.
    const parsedObj = parsed as Record<string, unknown>;
    const baseId = resolveId(topic, parsedObj.id);
    const { id, renamed } = await resolveFreeId(baseId);
    const candidate = {
      ...parsedObj,
      schemaVersion: 1,
      status: 'draft',
      id,
    };

    const result = knowledgePointSchema.safeParse(candidate);
    if (!result.success) {
      log.warn('Generated knowledge point failed schema validation', result.error.message);
      return apiError(
        'PARSE_FAILED',
        502,
        'Generated content did not match the knowledge-point schema',
        result.error.message,
      );
    }

    // Second pipeline stage: turn the explanation/teacherNotes kp-author just
    // produced into two independent lecture decks (real PPT scenes + 课堂动作
    // scripts). Degrades to empty decks internally on failure — never blocks
    // publishing the rest of the knowledge point.
    const { studentLecture, teacherLecture } = await generateLectureDecks({
      model: languageModel,
      title: result.data.title,
      module: result.data.module,
      explanationText: flattenExplanation(result.data.explanation),
      misconceptions: flattenMisconceptions(result.data.teacherNotes.misconceptions),
      suggestions: flattenSuggestions(result.data.teacherNotes.suggestions),
      stageId: result.data.id,
    });

    const withLecture = knowledgePointSchema.safeParse({
      ...result.data,
      studentLecture,
      teacherLecture,
    });
    if (!withLecture.success) {
      // Assembly bug, not a model problem (the LLM output already passed its
      // own schema inside generateLectureDecks) — ship the knowledge point
      // without decks rather than failing generation outright.
      log.error('Assembled lecture decks failed schema validation, shipping without them', withLecture.error.message);
      return apiSuccess({ knowledgePoint: result.data, idRenamed: renamed, baseId });
    }

    return apiSuccess({ knowledgePoint: withLecture.data, idRenamed: renamed, baseId });
  } catch (error) {
    log.error('Knowledge point generation failed:', error);
    return llmApiError(error);
  }
}
