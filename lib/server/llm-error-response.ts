import { APICallError, RetryError } from 'ai';
import { apiError } from '@/lib/server/api-response';

const HTTP_ERROR_MIN = 400;
const HTTP_ERROR_MAX = 599;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toHttpErrorStatus(value: unknown): number | undefined {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseInt(value, 10)
        : Number.NaN;

  return Number.isInteger(parsed) && parsed >= HTTP_ERROR_MIN && parsed <= HTTP_ERROR_MAX
    ? parsed
    : undefined;
}

function statusFromError(error: unknown, seen = new Set<unknown>()): number | undefined {
  if (!error || seen.has(error)) return undefined;
  seen.add(error);

  if (APICallError.isInstance(error)) {
    return toHttpErrorStatus(error.statusCode);
  }

  if (RetryError.isInstance(error)) {
    return (
      statusFromError(error.lastError, seen) ??
      error.errors
        .map((nested) => statusFromError(nested, seen))
        .find((status): status is number => status !== undefined)
    );
  }

  if (!isRecord(error)) return undefined;

  const status = toHttpErrorStatus(error.statusCode ?? error.status ?? error.status_code);
  if (status !== undefined) return status;

  return statusFromError(error.cause, seen) ?? statusFromError(error.lastError, seen);
}

function messageFromError(error: unknown, seen = new Set<unknown>()): string | undefined {
  if (!error || seen.has(error)) return undefined;
  seen.add(error);

  if (APICallError.isInstance(error)) {
    return typeof error.message === 'string' ? error.message : undefined;
  }

  if (RetryError.isInstance(error)) {
    return (
      messageFromError(error.lastError, seen) ??
      error.errors
        .map((nested) => messageFromError(nested, seen))
        .find((message): message is string => message !== undefined)
    );
  }

  if (!isRecord(error)) return undefined;

  if (typeof error.message === 'string') return error.message;
  return messageFromError(error.cause, seen) ?? messageFromError(error.lastError, seen);
}

/**
 * Some providers (confirmed: Kimi/Moonshot) return HTTP 429 for BOTH a real
 * rate limit and an account suspended for insufficient balance — the two are
 * indistinguishable by status code alone. Collapsing both into "rate limit,
 * try again shortly" is actively misleading for the balance case: retrying
 * can never succeed until the account is recharged, so a teacher (or this
 * project's own generation pipeline, which already retries a few times
 * before this handler ever sees the error) just burns time re-attempting a
 * request that is guaranteed to fail again. Distinguish it from the
 * provider's own error text instead.
 */
const INSUFFICIENT_BALANCE_PATTERN =
  /insufficient balance|insufficient credit|insufficient quota|please recharge|account.*suspended/i;

function isInsufficientBalance(error: unknown): boolean {
  const message = messageFromError(error);
  return message !== undefined && INSUFFICIENT_BALANCE_PATTERN.test(message);
}

function messageForStatus(status: number): string {
  if (status === 401 || status === 403) {
    return 'Upstream authentication or authorization failed.';
  }
  if (status === 404) return 'Upstream endpoint not found.';
  if (status === 429) return 'Upstream rate limit reached. Please try again shortly.';
  if (status >= 500) return 'Upstream model provider is temporarily unavailable. Please try again.';
  return 'Upstream provider rejected the request.';
}

/**
 * Preserve a provider's HTTP semantics for client retry classification without
 * exposing provider response bodies, URLs, or credential-adjacent details.
 */
export function llmApiError(error: unknown) {
  if (isInsufficientBalance(error)) {
    return apiError(
      'INSUFFICIENT_BALANCE',
      402,
      'Upstream provider account has insufficient balance — this is not a rate limit, retrying will not help. Recharge the provider account or switch to a different LLM provider.',
    );
  }

  const status = statusFromError(error);
  if (status === undefined) {
    return apiError('INTERNAL_ERROR', 500, 'Scene generation failed. Please try again.');
  }

  return apiError(
    status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
    status,
    messageForStatus(status),
  );
}
