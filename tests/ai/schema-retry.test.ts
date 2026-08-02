import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { zodRetryValidate } from '@/lib/ai/schema-retry';

describe('zodRetryValidate', () => {
  const schema = z.object({ title: z.string(), count: z.number() });

  it('accepts text that parses and matches the schema', () => {
    const validate = zodRetryValidate(schema);
    expect(validate('{"title": "ok", "count": 3}')).toBe(true);
  });

  it('accepts a fenced JSON response (extractJson strips the fence)', () => {
    const validate = zodRetryValidate(schema);
    expect(validate('```json\n{"title": "ok", "count": 3}\n```')).toBe(true);
  });

  it('returns feedback naming the field when the schema does not match', () => {
    const validate = zodRetryValidate(schema);
    const feedback = validate('{"title": "ok", "count": "not a number"}');
    expect(typeof feedback).toBe('string');
    expect(feedback).toContain('count');
  });

  it('returns feedback describing a JSON parse failure', () => {
    const validate = zodRetryValidate(schema);
    const feedback = validate('this is not json at all {{{');
    expect(typeof feedback).toBe('string');
    expect(feedback).toContain('JSON');
  });
});
