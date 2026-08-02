import type { z } from 'zod';
import { extractJson } from './extract-json';

/**
 * Builds a callLLM `validate()` from a zod schema: parse+validate the raw
 * text, and on failure return a string describing exactly what was wrong
 * instead of `false` — that string becomes the next retry attempt's
 * corrective feedback (see LLMRetryOptions.validate in lib/ai/llm.ts). Only
 * the first few issues are surfaced; a schema with many wrong fields
 * doesn't need the model to see all of them to course-correct, and a huge
 * feedback block would just eat into the next attempt's prompt budget.
 */
export function zodRetryValidate<T>(
  schema: z.ZodType<T>,
  options: {
    /**
     * Applied to the parsed JSON before validating — for output that is only
     * PART of a larger schema (e.g. kp-author's response, which excludes the
     * studentLecture/teacherLecture a later pipeline stage fills in). Without
     * this, validating a real model response against the full schema would
     * always fail on the fields this call was never asked to produce.
     */
    patch?: (parsed: unknown) => unknown;
  } = {},
): (text: string) => true | string {
  return (text: string) => {
    let parsed: unknown;
    try {
      parsed = extractJson(text);
    } catch (error) {
      return `你上一次的输出不是合法 JSON（${error instanceof Error ? error.message : String(error)}）。请只输出严格的 JSON，不要包含代码围栏或其他说明文字。`;
    }

    const result = schema.safeParse(options.patch ? options.patch(parsed) : parsed);
    if (result.success) return true;

    const issues = result.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    return `你上一次的输出没有通过校验：${issues}。请修正后重新输出完整的严格 JSON，不要只输出修正的部分。`;
  };
}
