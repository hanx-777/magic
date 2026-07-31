import { NextRequest } from 'next/server';
import { jsonrepair } from 'jsonrepair';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { llmApiError } from '@/lib/server/llm-error-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { callLLM } from '@/lib/ai/llm';
import { buildPrompt } from '@/lib/prompts';
import { knowledgePointSchema } from '@/lib/kp/schema';

const log = createLogger('KpGenerate');

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `kp-${Date.now()}`
  );
}

function extractJson(raw: string): unknown {
  const stripped = raw.trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '');
  return JSON.parse(jsonrepair(stripped));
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
        maxOutputTokens: 4096,
      },
      'kp-author',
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
    // pre-published, and the id is a slug of the teacher's own topic input
    // (not whatever the model invented) so it's predictable and stable.
    const candidate = {
      ...(parsed as Record<string, unknown>),
      schemaVersion: 1,
      status: 'draft',
      id: slugify(topic),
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

    return apiSuccess({ knowledgePoint: result.data });
  } catch (error) {
    log.error('Knowledge point generation failed:', error);
    return llmApiError(error);
  }
}
