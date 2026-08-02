import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireRole } from '@/lib/auth/server';
import { KnowledgePointNotFoundError, archiveKnowledgePoint, restoreKnowledgePoint } from '@/lib/kp/store';
import { KP_ID_PATTERN } from '@/lib/kp/schema';

const log = createLogger('KpArchive');

/**
 * Soft-delete/undelete for /teach/points. Archiving never deletes the row —
 * archiveKnowledgePoint just flips status so getKnowledgePoint and the
 * student-facing list both stop returning it, same soft-delete shape already
 * used for students (disabled_at) rather than a real DELETE, so any
 * historical reference (submissions, versions) stays intact.
 */
export async function PATCH(req: NextRequest) {
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');

  try {
    const body = (await req.json()) as { id?: string; action?: 'archive' | 'restore' };
    const { id, action } = body;
    if (!id || !KP_ID_PATTERN.test(id)) {
      return apiError('INVALID_REQUEST', 400, 'id is required');
    }
    if (action !== 'archive' && action !== 'restore') {
      return apiError('INVALID_REQUEST', 400, "action must be 'archive' or 'restore'");
    }

    if (action === 'archive') await archiveKnowledgePoint(id);
    else await restoreKnowledgePoint(id);

    return apiSuccess({ id, status: action === 'archive' ? 'archived' : 'draft' });
  } catch (error) {
    if (error instanceof KnowledgePointNotFoundError) {
      return apiError('INVALID_REQUEST', 404, error.message);
    }
    log.error('Knowledge point archive/restore failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}
