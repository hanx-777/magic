import { randomUUID } from 'crypto';
import { getDb } from '@/lib/db';

export interface Student {
  id: string;
  classId: string;
  studentNo: string;
  displayName: string;
  createdAt: number;
  lastSeenAt: number | null;
}

interface Row {
  id: string;
  class_id: string;
  student_no: string;
  display_name: string;
  created_at: number;
  last_seen_at: number | null;
}

const toStudent = (r: Row): Student => ({
  id: r.id,
  classId: r.class_id,
  studentNo: r.student_no,
  displayName: r.display_name,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
});

/** The single class id used while the product has no multi-class concept. */
export const DEFAULT_CLASS_ID = 'default';

export interface RosterEntry {
  studentNo: string;
  displayName: string;
}

/**
 * Parses the roster paste box: one student per line, `学号,姓名`
 * (comma, full-width comma, tab or whitespace separated). Tolerant on
 * purpose — a teacher pasting out of Excel should not have to think about
 * the delimiter — but it never guesses at a line it cannot split, it
 * reports it instead.
 */
export function parseRoster(input: string): { entries: RosterEntry[]; errors: string[] } {
  const entries: RosterEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  input.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(/[,，\t]+|\s{2,}|\s+/).filter(Boolean);
    if (parts.length < 2) {
      errors.push(`第 ${i + 1} 行无法解析（需要「学号,姓名」）：${line}`);
      return;
    }
    const [studentNo, ...rest] = parts;
    const displayName = rest.join(' ');
    if (seen.has(studentNo)) {
      errors.push(`第 ${i + 1} 行学号重复：${studentNo}`);
      return;
    }
    seen.add(studentNo);
    entries.push({ studentNo, displayName });
  });

  return { entries, errors };
}

/**
 * Adds roster entries, updating the display name of students that already
 * exist rather than creating a duplicate — re-importing a corrected roster
 * must not orphan the submissions already attached to a student id.
 */
export function upsertRoster(
  entries: RosterEntry[],
  classId = DEFAULT_CLASS_ID,
): { added: number; updated: number } {
  const db = getDb();
  let added = 0;
  let updated = 0;

  db.transaction(() => {
    const find = db.prepare('SELECT id FROM students WHERE class_id = ? AND student_no = ?');
    const insert = db.prepare(
      'INSERT INTO students (id, class_id, student_no, display_name, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const rename = db.prepare('UPDATE students SET display_name = ? WHERE id = ?');

    for (const e of entries) {
      const existing = find.get(classId, e.studentNo) as { id: string } | undefined;
      if (existing) {
        rename.run(e.displayName, existing.id);
        updated++;
      } else {
        insert.run(randomUUID(), classId, e.studentNo, e.displayName, Date.now());
        added++;
      }
    }
  })();

  return { added, updated };
}

/** Roster lookup used at sign-in. Returns null when the number is not enrolled. */
export function findStudentByNumber(
  studentNo: string,
  classId = DEFAULT_CLASS_ID,
): Student | null {
  const row = getDb()
    .prepare('SELECT * FROM students WHERE class_id = ? AND student_no = ?')
    .get(classId, studentNo) as Row | undefined;
  return row ? toStudent(row) : null;
}

export function getStudent(id: string): Student | null {
  const row = getDb().prepare('SELECT * FROM students WHERE id = ?').get(id) as Row | undefined;
  return row ? toStudent(row) : null;
}

export function listStudents(classId = DEFAULT_CLASS_ID): Student[] {
  const rows = getDb()
    .prepare('SELECT * FROM students WHERE class_id = ? ORDER BY student_no')
    .all(classId) as Row[];
  return rows.map(toStudent);
}

export function touchStudent(id: string): void {
  getDb().prepare('UPDATE students SET last_seen_at = ? WHERE id = ?').run(Date.now(), id);
}

export function removeStudent(id: string): void {
  getDb().prepare('DELETE FROM students WHERE id = ?').run(id);
}
