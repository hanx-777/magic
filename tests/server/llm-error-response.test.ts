import { describe, expect, it } from 'vitest';
import { APICallError, RetryError } from 'ai';
import { llmApiError } from '@/lib/server/llm-error-response';

/**
 * Regression coverage for a real production confusion: Kimi/Moonshot
 * returns HTTP 429 for both a genuine rate limit AND an account suspended
 * for insufficient balance. Before this fix, both collapsed into "Upstream
 * rate limit reached. Please try again shortly." — actively misleading for
 * the balance case, since no amount of retrying fixes it. See the real
 * error this was reported against: "Your account org-... is suspended due
 * to insufficient balance, please recharge your account or check your plan
 * and billing details."
 */
describe('llmApiError', () => {
  it('classifies a real rate limit (429, no balance wording) as RATE_LIMITED', () => {
    const error = new APICallError({
      message: 'Too many requests',
      url: 'https://api.example.com/v1/chat',
      requestBodyValues: {},
      statusCode: 429,
    });

    const response = llmApiError(error);
    expect(response.status).toBe(429);
  });

  it('classifies a 429 with "insufficient balance" wording as INSUFFICIENT_BALANCE, not RATE_LIMITED', () => {
    const error = new APICallError({
      message:
        'Your account org-da0be7461a264ee59d79fa49bf96a7c3 <ak-fbootoncrq7i11a936xi> is suspended due to insufficient balance, please recharge your account or check your plan and billing details',
      url: 'https://api.moonshot.cn/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 429,
    });

    const response = llmApiError(error);
    expect(response.status).toBe(402);
  });

  it('finds the insufficient-balance wording through a RetryError wrapper (matches the real AI SDK failure shape)', async () => {
    const inner = new APICallError({
      message: 'Your account is suspended due to insufficient balance, please recharge your account',
      url: 'https://api.moonshot.cn/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 429,
    });
    const retryError = new RetryError({
      message: 'Failed after 3 attempts.',
      reason: 'maxRetriesExceeded',
      errors: [inner, inner, inner],
    });

    const response = llmApiError(retryError);
    expect(response.status).toBe(402);
    const body = await response.json();
    expect(body.errorCode).toBe('INSUFFICIENT_BALANCE');
    expect(body.error).toMatch(/not a rate limit/i);
  });

  it('leaves an unrelated 401 unaffected', () => {
    const error = new APICallError({
      message: 'Invalid API key',
      url: 'https://api.example.com/v1/chat',
      requestBodyValues: {},
      statusCode: 401,
    });

    const response = llmApiError(error);
    expect(response.status).toBe(401);
  });

  it('falls back to a generic 500 for an error with no discoverable status', () => {
    const response = llmApiError(new Error('something unrelated broke'));
    expect(response.status).toBe(500);
  });
});
