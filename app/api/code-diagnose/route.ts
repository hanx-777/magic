import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { llmApiError } from '@/lib/server/llm-error-response';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { callLLM } from '@/lib/ai/llm';
import { buildPrompt } from '@/lib/prompts';

const log = createLogger('CodeDiagnose');

interface FailingCase {
  description?: string;
  verdict: string;
  expectedOutput: string;
  actualOutput?: string;
  errorMessage?: string;
  errorType?: string;
}

function formatFailingCases(cases: FailingCase[]): string {
  return cases
    .map((c, i) => {
      const lines = [`用例 ${i + 1}${c.description ? `（${c.description}）` : ''}：${c.verdict}`];
      lines.push(`  期望输出: ${JSON.stringify(c.expectedOutput)}`);
      if (c.actualOutput !== undefined) lines.push(`  实际输出: ${JSON.stringify(c.actualOutput)}`);
      if (c.errorMessage) lines.push(`  错误信息: ${c.errorType ? `${c.errorType}: ` : ''}${c.errorMessage}`);
      return lines.join('\n');
    })
    .join('\n\n');
}

function parseDiagnosisJson(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '');
  return JSON.parse(trimmed);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { exerciseDescription, studentCode, verdict, failingCases } = body as {
      exerciseDescription?: string;
      studentCode?: string;
      verdict?: string;
      failingCases?: FailingCase[];
    };

    if (!exerciseDescription || !studentCode || !Array.isArray(failingCases) || failingCases.length === 0) {
      return apiError('MISSING_REQUIRED_FIELD', 400, 'exerciseDescription, studentCode, and failingCases are required');
    }

    let languageModel;
    try {
      const resolved = await resolveModelFromRequest(req, body, 'code-diagnose');
      languageModel = resolved.model;
    } catch (error) {
      return apiError('INVALID_REQUEST', 401, error instanceof Error ? error.message : String(error));
    }

    const prompt = buildPrompt('code-diagnose', {
      exerciseDescription,
      studentCode,
      verdict: verdict ?? 'WA',
      failingCases: formatFailingCases(failingCases),
    });
    if (!prompt) {
      return apiError('INTERNAL_ERROR', 500, 'Failed to load the code-diagnose prompt template');
    }

    const { text } = await callLLM(
      {
        model: languageModel,
        system: prompt.system,
        prompt: prompt.user,
        // Generous for the same reason as kp-author: a mandatory-thinking
        // model (e.g. Kimi K3) spends part of this budget on reasoning
        // tokens before emitting the actual JSON answer, so 512 was too
        // tight and produced an empty response.
        maxOutputTokens: 4000,
      },
      'code-diagnose',
      undefined,
      { mode: 'disabled', enabled: false },
    );

    let diagnosis: unknown;
    try {
      diagnosis = parseDiagnosisJson(text);
    } catch (error) {
      log.warn('Failed to parse diagnosis JSON from LLM output', error);
      return apiError('PARSE_FAILED', 502, 'Model returned a non-JSON diagnosis');
    }

    if (
      !diagnosis ||
      typeof diagnosis !== 'object' ||
      typeof (diagnosis as Record<string, unknown>).likelyCause !== 'string' ||
      typeof (diagnosis as Record<string, unknown>).hint !== 'string' ||
      typeof (diagnosis as Record<string, unknown>).knowledgePoint !== 'string'
    ) {
      return apiError('PARSE_FAILED', 502, 'Model returned an incomplete diagnosis');
    }

    return apiSuccess({ diagnosis });
  } catch (error) {
    log.error('Code diagnosis failed:', error);
    return llmApiError(error);
  }
}
