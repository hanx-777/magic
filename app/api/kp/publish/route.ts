import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { knowledgePointSchema } from '@/lib/kp/schema';
import { publishKnowledgePoint } from '@/lib/kp/store';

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
    log.error('Knowledge point publish failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}
