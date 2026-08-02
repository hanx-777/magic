import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-students-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

describe('parseRoster', () => {
  it('keeps a name that contains a space', async () => {
    const { parseRoster } = await import('@/lib/students/store');
    // Splitting on any whitespace turned "王 小明" into two columns; the
    // name is a single field and only real separators may split it.
    const { entries } = parseRoster('1001,王 小明');
    expect(entries).toEqual([{ studentNo: '1001', displayName: '王 小明' }]);
  });

  it('takes only the first two columns of an Excel paste, and says so', async () => {
    const { parseRoster } = await import('@/lib/students/store');
    const { entries, errors } = parseRoster('1001\t王小明\t三年二班');
    // Previously the extra column was silently appended to the name.
    expect(entries).toEqual([{ studentNo: '1001', displayName: '王小明' }]);
    expect(errors.join()).toContain('只取了前两列');
  });

  it('accepts comma, full-width comma and tab, and reports unsplittable lines', async () => {
    const { parseRoster } = await import('@/lib/students/store');
    const { entries, errors } = parseRoster('1,甲\n2，乙\n3\t丙\nbroken\n\n');
    expect(entries.map((e) => e.studentNo)).toEqual(['1', '2', '3']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('broken');
  });
});

describe('student disable (H4 regression)', () => {
  async function setup() {
    const students = await import('@/lib/students/store');
    students.upsertRoster([{ studentNo: '001', displayName: '张三' }]);
    return { students, a: students.findStudentByNumber('001')! };
  }

  it('disables instead of deleting, so submitted work survives', async () => {
    const { students, a } = await setup();
    const progress = await import('@/lib/progress/store');
    progress.recordCodeSubmission(a.id, 'kp-1', {
      code: 'print(1)',
      verdict: 'AC',
      passedCases: 1,
      totalCases: 1,
    });

    // A hard DELETE threw here: every progress table holds a RESTRICT
    // foreign key, and the roster UI swallowed the resulting 500 so the
    // button appeared to do nothing at all.
    expect(() => students.removeStudent(a.id)).not.toThrow();

    // Signed out of the class…
    expect(students.findStudentByNumber('001')).toBeNull();
    expect(students.isStudentActive(a.id)).toBe(false);
    // …but the record is still there for the teacher.
    expect(progress.getStudentKpState(a.id, 'kp-1').lastCode).toBe('print(1)');
    const analytics = await import('@/lib/progress/analytics');
    expect(analytics.listSubmissionsForKp('kp-1')).toHaveLength(1);
  });

  it('can be restored, and re-importing the roster reactivates', async () => {
    const { students, a } = await setup();

    students.removeStudent(a.id);
    students.restoreStudent(a.id);
    expect(students.findStudentByNumber('001')?.id).toBe(a.id);

    students.removeStudent(a.id);
    // Putting the number back on the roster is the natural "they're in the
    // class again" gesture and must not create a second student.
    const result = students.upsertRoster([{ studentNo: '001', displayName: '张三' }]);
    expect(result).toEqual({ added: 0, updated: 1 });
    expect(students.findStudentByNumber('001')?.id).toBe(a.id);
    expect(students.listStudents()).toHaveLength(1);
  });

  it('still lists disabled students so the teacher can see and undo', async () => {
    const { students, a } = await setup();
    students.removeStudent(a.id);
    const listed = students.listStudents();
    expect(listed).toHaveLength(1);
    expect(listed[0].disabledAt).toBeTypeOf('number');
  });
});
