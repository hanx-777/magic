import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { llmApiError } from '@/lib/server/llm-error-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { callLLM } from '@/lib/ai/llm';
import { extractJson } from '@/lib/ai/extract-json';
import { buildPrompt } from '@/lib/prompts';
import { knowledgePointSchema } from '@/lib/kp/schema';
import type { ExplanationBlock, TeacherNotes } from '@/lib/kp/types';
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

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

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
  if (typeof modelProposedId === 'string' && SLUG_RE.test(modelProposedId)) {
    return modelProposedId;
  }
  const fromTopic = slugify(topic);
  if (SLUG_RE.test(fromTopic)) return fromTopic;
  return `kp-${Date.now()}`;
}

export async function POST(req: NextRequest) {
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
      undefined,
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
    const candidate = {
      ...parsedObj,
      schemaVersion: 1,
      status: 'draft',
      id: resolveId(topic, parsedObj.id),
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
      return apiSuccess({ knowledgePoint: result.data });
    }

    return apiSuccess({ knowledgePoint: withLecture.data });
  } catch (error) {
    log.error('Knowledge point generation failed:', error);
    return llmApiError(error);
  }
}
