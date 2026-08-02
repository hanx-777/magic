import { NextRequest } from 'next/server';
import { createLogger } from '@/lib/logger';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { requireRole } from '@/lib/auth/server';
import {
  listStudents,
  parseRoster,
  removeStudent,
  restoreStudent,
  upsertRoster,
} from '@/lib/students/store';

const log = createLogger('Roster');

/** Teacher-only; the middleware also gates /api/roster, this is defence in depth. */
export async function GET(req: NextRequest) {
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');
  return apiSuccess({ students: listStudents() });
}

export async function POST(req: NextRequest) {
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');

  let body: { text?: string };
  try {
    body = await req.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, '请求格式错误');
  }
  if (typeof body.text !== 'string' || !body.text.trim()) {
    return apiError('MISSING_REQUIRED_FIELD', 400, '请粘贴花名册内容');
  }

  const { entries, errors } = parseRoster(body.text);
  if (entries.length === 0) {
    return apiError('INVALID_REQUEST', 400, '没有解析出任何学生', errors.join('\n'));
  }

  try {
    const result = upsertRoster(entries);
    log.info(`Roster import: +${result.added} new, ${result.updated} updated`);
    return apiSuccess({ ...result, errors });
  } catch (error) {
    log.error('Roster import failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}

/** Disable a student (soft delete), or reactivate one with `?restore=1`. */
export async function DELETE(req: NextRequest) {
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return apiError('MISSING_REQUIRED_FIELD', 400, '缺少 id');

  // The POST handler had a try/catch and this did not, so any store-level
  // failure here reached the client as an opaque 500 that the roster page
  // silently ignored.
  try {
    if (req.nextUrl.searchParams.get('restore') === '1') {
      restoreStudent(id);
      return apiSuccess({ restored: true });
    }
    removeStudent(id);
    return apiSuccess({ disabled: true });
  } catch (error) {
    log.error('Roster update failed:', error);
    return apiError('INTERNAL_ERROR', 500, error instanceof Error ? error.message : String(error));
  }
}
