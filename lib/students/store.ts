import { randomUUID } from "crypto";
import { getDb } from "@/lib/db";
import {
  ensureStudentAccount,
  revokeStudentAuthSessions,
} from "@/lib/auth/accounts";

export interface Student {
  id: string;
  classId: string;
  studentNo: string;
  displayName: string;
  createdAt: number;
  lastSeenAt: number | null;
  /** Non-null once disabled: can no longer sign in, records are kept. */
  disabledAt: number | null;
  hasPassword: boolean;
}

interface Row {
  id: string;
  class_id: string;
  student_no: string;
  display_name: string;
  created_at: number;
  last_seen_at: number | null;
  disabled_at: number | null;
  has_password?: number;
}

const toStudent = (r: Row): Student => ({
  id: r.id,
  classId: r.class_id,
  studentNo: r.student_no,
  displayName: r.display_name,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
  disabledAt: r.disabled_at,
  hasPassword: r.has_password === 1,
});

/** The single class id used while the product has no multi-class concept. */
export const DEFAULT_CLASS_ID = "default";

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
export function parseRoster(input: string): {
  entries: RosterEntry[];
  errors: string[];
} {
  const entries: RosterEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  input.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;

    // Split on real column separators only. Splitting on any whitespace also
    // split names that contain a space, and an Excel paste with a third
    // column silently ended up with "王小明 三年二班" as the student's name
    // with no error reported. Extra columns are now dropped deliberately.
    const parts = line
      .split(/[,，\t]/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length < 2) {
      errors.push(`第 ${i + 1} 行无法解析（需要「学号,姓名」）：${line}`);
      return;
    }
    const [studentNo, displayName] = parts;
    if (seen.has(studentNo)) {
      errors.push(`第 ${i + 1} 行学号重复：${studentNo}`);
      return;
    }
    if (parts.length > 2) {
      errors.push(
        `第 ${i + 1} 行只取了前两列（学号、姓名），其余已忽略：${line}`,
      );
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
    const find = db.prepare(
      "SELECT id FROM students WHERE class_id = ? AND student_no = ?",
    );
    const insert = db.prepare(
      "INSERT INTO students (id, class_id, student_no, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    // Re-importing a disabled student reactivates them: putting a number back
    // on the roster is exactly the gesture that means "this person is in the
    // class again", and their existing work is still attached to the row.
    const rename = db.prepare(
      "UPDATE students SET display_name = ?, disabled_at = NULL WHERE id = ?",
    );

    for (const e of entries) {
      const existing = find.get(classId, e.studentNo) as
        | { id: string }
        | undefined;
      if (existing) {
        rename.run(e.displayName, existing.id);
        ensureStudentAccount(db, existing.id, e.studentNo);
        updated++;
      } else {
        const studentId = randomUUID();
        insert.run(studentId, classId, e.studentNo, e.displayName, Date.now());
        ensureStudentAccount(db, studentId, e.studentNo);
        added++;
      }
    }
  })();

  return { added, updated };
}

/**
 * Roster lookup used at sign-in. Returns null when the number is not
 * enrolled OR has been disabled — a disabled student must not be able to
 * sign back in, while their existing records stay queryable by the teacher.
 */
export function findStudentByNumber(
  studentNo: string,
  classId = DEFAULT_CLASS_ID,
): Student | null {
  const row = getDb()
    .prepare(
      `SELECT s.*,
              CASE WHEN ua.password_hash IS NULL THEN 0 ELSE 1 END AS has_password
         FROM students s
         LEFT JOIN user_accounts ua ON ua.student_id = s.id
        WHERE s.class_id = ? AND s.student_no = ? AND s.disabled_at IS NULL`,
    )
    .get(classId, studentNo) as Row | undefined;
  return row ? toStudent(row) : null;
}

/** True when the id refers to a student who may still record work. */
export function isStudentActive(id: string): boolean {
  const row = getDb()
    .prepare("SELECT 1 FROM students WHERE id = ? AND disabled_at IS NULL")
    .get(id);
  return row !== undefined;
}

export function getStudent(id: string): Student | null {
  const row = getDb()
    .prepare(
      `SELECT s.*,
              CASE WHEN ua.password_hash IS NULL THEN 0 ELSE 1 END AS has_password
         FROM students s
         LEFT JOIN user_accounts ua ON ua.student_id = s.id
        WHERE s.id = ?`,
    )
    .get(id) as Row | undefined;
  return row ? toStudent(row) : null;
}

export function listStudents(classId = DEFAULT_CLASS_ID): Student[] {
  const rows = getDb()
    .prepare(
      `SELECT s.*,
              CASE WHEN ua.password_hash IS NULL THEN 0 ELSE 1 END AS has_password
         FROM students s
         LEFT JOIN user_accounts ua ON ua.student_id = s.id
        WHERE s.class_id = ?
        ORDER BY s.student_no`,
    )
    .all(classId) as Row[];
  return rows.map(toStudent);
}

export function touchStudent(id: string): void {
  getDb()
    .prepare("UPDATE students SET last_seen_at = ? WHERE id = ?")
    .run(Date.now(), id);
}

/**
 * Disables a student rather than deleting the row.
 *
 * A hard DELETE could not work: every progress table holds a RESTRICT
 * foreign key to students(id), so removing anyone who had submitted work
 * threw a constraint error that the roster UI swallowed — the teacher
 * clicked ✕ and nothing happened, with no message. Cascading instead would
 * destroy submitted work, which is the only data in this product that cannot
 * be rebuilt. Disabling keeps the records queryable and is reversible.
 */
export function removeStudent(id: string): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare("UPDATE students SET disabled_at = ? WHERE id = ?").run(
      Date.now(),
      id,
    );
    revokeStudentAuthSessions(id, db);
  })();
}

/** Undo removeStudent — the student can sign in again. */
export function restoreStudent(id: string): void {
  getDb()
    .prepare("UPDATE students SET disabled_at = NULL WHERE id = ?")
    .run(id);
}
