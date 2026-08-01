import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

/**
 * Covers the records that make a classroom trial possible at all — before
 * these tables existed a student's answers and code lived in React state and
 * were gone on refresh, so a teacher had no way to know whether anyone had
 * studied.
 */

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-progress-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
  const seedDir = path.join(tmpDir, 'content');
  fs.mkdirSync(seedDir);
  process.env.MAGIC_CONTENT_DIR = seedDir;
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
});

async function seedStudents() {
  const students = await import('@/lib/students/store');
  students.upsertRoster([
    { studentNo: '001', displayName: '张三' },
    { studentNo: '002', displayName: '李四' },
  ]);
  return {
    students,
    a: students.findStudentByNumber('001')!,
    b: students.findStudentByNumber('002')!,
  };
}

describe('roster', () => {
  it('parses 学号,姓名 lines and reports the ones it cannot split', async () => {
    const { parseRoster } = await import('@/lib/students/store');
    const { entries, errors } = parseRoster('001,张三\n002，李四\n003\t王五\nbroken\n\n');
    expect(entries).toEqual([
      { studentNo: '001', displayName: '张三' },
      { studentNo: '002', displayName: '李四' },
      { studentNo: '003', displayName: '王五' },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('broken');
  });

  it('re-importing updates the name without creating a second student', async () => {
    const { students, a } = await seedStudents();
    const result = students.upsertRoster([{ studentNo: '001', displayName: '张三丰' }]);
    expect(result).toEqual({ added: 0, updated: 1 });
    expect(students.listStudents()).toHaveLength(2);
    // Same row, so anything already attributed to this student survives.
    expect(students.findStudentByNumber('001')!.id).toBe(a.id);
    expect(students.findStudentByNumber('001')!.displayName).toBe('张三丰');
  });

  it('does not find a student who is not on the roster', async () => {
    const { students } = await seedStudents();
    expect(students.findStudentByNumber('999')).toBeNull();
  });
});

describe('progress records', () => {
  it('keeps every concept attempt and takes the best score, not the latest', async () => {
    const { a } = await seedStudents();
    const p = await import('@/lib/progress/store');

    p.recordConceptAttempt(a.id, 'kp-1', [
      { questionId: 'q1', selected: ['A'], isCorrect: true },
      { questionId: 'q2', selected: ['B'], isCorrect: true },
    ]);
    // A worse second pass must not erase the earlier achievement.
    p.recordConceptAttempt(a.id, 'kp-1', [
      { questionId: 'q1', selected: ['C'], isCorrect: false },
      { questionId: 'q2', selected: ['B'], isCorrect: true },
    ]);

    const [progress] = p.listStudentProgress(a.id);
    expect(progress.conceptBest).toBe(2);
    expect(progress.conceptTotal).toBe(2);

    // …while the restore path shows what they most recently answered.
    const state = p.getStudentKpState(a.id, 'kp-1');
    expect(state.lastAttempt?.answers.q1).toEqual(['C']);
  });

  it('keeps every code submission, and marks solved once any run is AC', async () => {
    const { a } = await seedStudents();
    const p = await import('@/lib/progress/store');

    p.recordCodeSubmission(a.id, 'kp-1', {
      code: 'wrong',
      verdict: 'WA',
      passedCases: 1,
      totalCases: 4,
    });
    p.recordCodeSubmission(a.id, 'kp-1', {
      code: 'right',
      verdict: 'AC',
      passedCases: 4,
      totalCases: 4,
    });

    const [progress] = p.listStudentProgress(a.id);
    expect(progress.submissionCount).toBe(2);
    expect(progress.codeSolved).toBe(true);
    expect(p.getStudentKpState(a.id, 'kp-1').lastCode).toBe('right');
  });

  it('keeps one student’s records out of another’s', async () => {
    const { a, b } = await seedStudents();
    const p = await import('@/lib/progress/store');

    p.recordCodeSubmission(a.id, 'kp-1', {
      code: 'A only',
      verdict: 'AC',
      passedCases: 1,
      totalCases: 1,
    });

    expect(p.getStudentKpState(b.id, 'kp-1').lastCode).toBeNull();
    expect(p.listStudentProgress(b.id)).toHaveLength(0);
  });
});

describe('class analytics', () => {
  it('lists every enrolled student for a knowledge point, including non-starters', async () => {
    const { a } = await seedStudents();
    const p = await import('@/lib/progress/store');
    const analytics = await import('@/lib/progress/analytics');

    p.recordLectureView(a.id, 'kp-1');

    const rows = analytics.listStudentRowsForKp('kp-1');
    // Two enrolled, only one active — the inactive row is the one a teacher
    // most needs to see, so it must not be dropped.
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.studentNo === '001')!.lectureFinished).toBe(true);
    expect(rows.find((r) => r.studentNo === '002')!.lastActiveAt).toBeNull();
  });

  it('breaks answers down per question using each student’s latest attempt only', async () => {
    const { a, b } = await seedStudents();
    const p = await import('@/lib/progress/store');
    const analytics = await import('@/lib/progress/analytics');

    // A answers wrong, then corrects themselves.
    p.recordConceptAttempt(a.id, 'kp-1', [{ questionId: 'q1', selected: ['B'], isCorrect: false }]);
    p.recordConceptAttempt(a.id, 'kp-1', [{ questionId: 'q1', selected: ['A'], isCorrect: true }]);
    p.recordConceptAttempt(b.id, 'kp-1', [{ questionId: 'q1', selected: ['B'], isCorrect: false }]);

    const [q1] = analytics.questionBreakdownForKp('kp-1');
    expect(q1.answeredBy).toBe(2);
    expect(q1.correctCount).toBe(1);
    // A's superseded first answer must not inflate B's wrong option.
    expect(q1.optionCounts).toEqual({ A: 1, B: 1 });
  });
});
