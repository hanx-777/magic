import { NextRequest } from 'next/server';
import { apiError } from '@/lib/server/api-response';
import { requireRole } from '@/lib/auth/server';
import { KP_ID_PATTERN } from '@/lib/kp/schema';
import { listStudentRowsForKp } from '@/lib/progress/analytics';

/** RFC4180 quoting; a name or id containing a comma must not shift columns. */
function csvCell(v: string | number | null): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // Neutralise spreadsheet formulas. Names and student numbers are pasted in
  // by the teacher from their own files, and a cell starting with = + - or @
  // executes when they open this export in Excel.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Per-student rows for one knowledge point as CSV. A teacher will want this
 * data in their own gradebook or spreadsheet, and an export is far cheaper
 * than growing this dashboard until it can answer every question itself.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ kpId: string }> },
) {
  if (!(await requireRole(req, 'teacher'))) return apiError('INVALID_REQUEST', 403, '需要教师权限');

  const { kpId } = await params;
  if (!KP_ID_PATTERN.test(kpId)) return apiError('INVALID_REQUEST', 400, 'kpId 不合法');

  const rows = await listStudentRowsForKp(kpId);
  const header = ['学号', '姓名', '看过讲解', '概念检查得分', '概念检查总分', '练习通过', '提交次数', '最近活动'];
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [
        csvCell(r.studentNo),
        csvCell(r.displayName),
        r.lectureFinished ? '是' : '否',
        csvCell(r.conceptBest),
        csvCell(r.conceptTotal),
        r.codeSolved ? '是' : '否',
        r.submissionCount,
        r.lastActiveAt ? new Date(r.lastActiveAt).toLocaleString('zh-CN') : '',
      ].join(','),
    ),
  ];

  // BOM so Excel on Windows detects UTF-8 and does not mangle the Chinese
  // headers — without it this opens as mojibake for most teachers.
  const body = '﻿' + lines.join('\r\n');

  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(kpId)}-learning.csv"`,
    },
  });
}
