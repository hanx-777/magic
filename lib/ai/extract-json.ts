import { jsonrepair } from 'jsonrepair';

/**
 * Strip a possible markdown code-fence wrapper and repair near-valid JSON
 * before parsing. Shared by every route that asks an LLM for structured
 * output — models occasionally wrap JSON in ```json fences despite being
 * told not to, and jsonrepair recovers from the usual small malformations
 * (trailing commas, unescaped quotes) instead of failing the whole call.
 */
export function extractJson(raw: string): unknown {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/, '')
    .replace(/```\s*$/, '');
  return JSON.parse(jsonrepair(stripped));
}

/** Same fence-stripping, for routes whose LLM output is raw text (e.g. an HTML document) rather than JSON. */
export function stripCodeFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:html|json)?\s*/, '')
    .replace(/```\s*$/, '');
}
