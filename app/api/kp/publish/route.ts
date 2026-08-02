import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireRole } from '@/lib/auth/server';
import { knowledgePointSchema } from '@/lib/kp/schema';
import {
  KnowledgePointExistsError,
  VersionConflictError,
  publishKnowledgePoint,
} from '@/lib/kp/store';

const log = createLogger('KpPublish');

/**
 * Publishing writes content/knowledge-points/<id>.json with status forced
 * to 'published' — the same file app/learn/[kpId]/page.tsx reads. The
 * client-submitted knowledge point is re-validated here regardless of
 * whether /api/kp/generate already validated it: this route must not trust
 * a teacher's browser to have not been tampered with, and it may in the
 * future be called with a hand-edited draft that never went through
 * generate at all.
 */
export async function POST(req: NextRequest) {
  // Second line of defence behind the middleware's prefix gate. These two
  // routes are the ones that spend real money and overwrite published
  // content, so they should not be the only ones relying on a single string
  // match in one file — the lower-value roster and export routes already
  // re-check, which had the protection exactly inverted.
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');

  try {
    const body = await req.json();
    const result = knowledgePointSchema.safeParse(body);
    if (!result.success) {
      return apiError(
        'INVALID_REQUEST',
        400,
        'Knowledge point failed schema validation',
        result.error.message,
      );
    }

    await publishKnowledgePoint(result.data);
    return apiSuccess({ id: result.data.id });
  } catch (error) {
    // A concurrent edit is an expected, recoverable outcome the store raises
    // a dedicated error for — it must not reach the teacher as a 500 telling
    // them the server broke. The store's own docs said callers map these to
    // 409; until now no caller did.
    if (error instanceof VersionConflictError || error instanceof KnowledgePointExistsError) {
      return apiError('INVALID_REQUEST', 409, error.message);
    }
    log.error('Knowledge point publish failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}
