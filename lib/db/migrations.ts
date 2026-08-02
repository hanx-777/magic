import type DatabaseType from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: string;
}

/**
 * Ordered, append-only schema history. Never edit a shipped migration —
 * add a new one. `version` must be contiguous starting at 1; runMigrations
 * asserts that, so a bad merge that duplicates or skips a number fails
 * loudly at startup instead of silently leaving the schema half-applied.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'knowledge_points',
    up: `
      CREATE TABLE knowledge_points (
        id          TEXT PRIMARY KEY,
        version     INTEGER NOT NULL,
        status      TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
        title       TEXT NOT NULL,
        module      TEXT NOT NULL,
        difficulty  INTEGER NOT NULL,
        doc         TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      CREATE INDEX idx_kp_status ON knowledge_points(status);

      CREATE TABLE knowledge_point_versions (
        kp_id       TEXT NOT NULL,
        version     INTEGER NOT NULL,
        doc         TEXT NOT NULL,
        note        TEXT,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (kp_id, version)
      );
    `,
  },
  {
    version: 2,
    name: 'students_and_progress',
    up: `
      CREATE TABLE students (
        id            TEXT PRIMARY KEY,
        class_id      TEXT NOT NULL,
        student_no    TEXT NOT NULL,
        display_name  TEXT NOT NULL,
        created_at    INTEGER NOT NULL,
        last_seen_at  INTEGER,
        UNIQUE (class_id, student_no)
      );

      -- One row per submitted concept-check run. Kept per-attempt rather than
      -- one-row-per-student so a teacher can see whether a student improved on
      -- a second pass, not just their latest score.
      CREATE TABLE concept_attempts (
        id             TEXT PRIMARY KEY,
        student_id     TEXT NOT NULL REFERENCES students(id),
        kp_id          TEXT NOT NULL,
        attempt_no     INTEGER NOT NULL,
        correct_count  INTEGER NOT NULL,
        total          INTEGER NOT NULL,
        created_at     INTEGER NOT NULL
      );
      CREATE INDEX idx_ca_student_kp ON concept_attempts(student_id, kp_id);
      CREATE INDEX idx_ca_kp ON concept_attempts(kp_id);

      -- Question-level, so "70% of the class picked B on Q3" is one query.
      -- That per-option breakdown is the single most actionable number the
      -- dashboard can give a teacher, and it is unrecoverable from a score.
      CREATE TABLE concept_answers (
        attempt_id   TEXT NOT NULL REFERENCES concept_attempts(id),
        question_id  TEXT NOT NULL,
        selected     TEXT NOT NULL,
        is_correct   INTEGER NOT NULL,
        PRIMARY KEY (attempt_id, question_id)
      );

      -- Every run, not just the last one: how a student got from a failing
      -- submission to a passing one is the part with teaching value.
      CREATE TABLE code_submissions (
        id            TEXT PRIMARY KEY,
        student_id    TEXT NOT NULL REFERENCES students(id),
        kp_id         TEXT NOT NULL,
        code          TEXT NOT NULL,
        verdict       TEXT NOT NULL,
        passed_cases  INTEGER NOT NULL,
        total_cases   INTEGER NOT NULL,
        total_ms      REAL,
        report        TEXT,
        created_at    INTEGER NOT NULL
      );
      CREATE INDEX idx_cs_student_kp ON code_submissions(student_id, kp_id);
      CREATE INDEX idx_cs_kp ON code_submissions(kp_id);

      -- Materialized on write. The dashboard and the /learn badges read this
      -- directly instead of aggregating across the two tables above on every
      -- page view.
      CREATE TABLE kp_progress (
        student_id        TEXT NOT NULL REFERENCES students(id),
        kp_id             TEXT NOT NULL,
        lecture_finished  INTEGER NOT NULL DEFAULT 0,
        concept_best      INTEGER,
        concept_total     INTEGER,
        code_solved       INTEGER NOT NULL DEFAULT 0,
        submission_count  INTEGER NOT NULL DEFAULT 0,
        first_seen_at     INTEGER NOT NULL,
        last_active_at    INTEGER NOT NULL,
        PRIMARY KEY (student_id, kp_id)
      );
      CREATE INDEX idx_progress_kp ON kp_progress(kp_id);
    `,
  },
  {
    version: 3,
    name: 'app_secrets_soft_delete_idempotency',
    up: `
      -- Server-side secrets that must never be derived from anything a user
      -- types. The session signing key used to fall back to ACCESS_CODE,
      -- which is the same string handed to students as the class code — so
      -- any student could sign themselves a teacher cookie.
      CREATE TABLE app_secrets (
        name        TEXT PRIMARY KEY,
        value       TEXT NOT NULL,
        created_at  INTEGER NOT NULL
      );

      -- Soft delete. The foreign keys from every progress table are RESTRICT,
      -- so a hard DELETE of a student who had submitted anything threw and
      -- the roster button silently did nothing. Disabling also preserves the
      -- work, which is the one thing in this product that can't be rebuilt.
      ALTER TABLE students ADD COLUMN disabled_at INTEGER;

      -- Lets a retried submission be recognised instead of inserted twice.
      -- The client already generated a clientId but never sent it, so a lost
      -- response inflated the "attempts" count a teacher reads.
      ALTER TABLE code_submissions ADD COLUMN client_id TEXT;
      CREATE UNIQUE INDEX idx_cs_client ON code_submissions(client_id)
        WHERE client_id IS NOT NULL;

      ALTER TABLE concept_attempts ADD COLUMN client_id TEXT;
      CREATE UNIQUE INDEX idx_ca_client ON concept_attempts(client_id)
        WHERE client_id IS NOT NULL;
    `,
  },
];

/**
 * Applies every migration newer than the database's current user_version,
 * each inside its own transaction. `user_version` is a SQLite pragma stored
 * in the file header, so the schema version travels with the database file
 * rather than needing a bookkeeping table of its own.
 */
export function runMigrations(db: DatabaseType.Database): number {
  MIGRATIONS.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(
        `Migration list is not contiguous: expected version ${i + 1} at index ${i}, got ${m.version} (${m.name})`,
      );
    }
  });

  const current = db.pragma('user_version', { simple: true }) as number;
  const pending = MIGRATIONS.filter((m) => m.version > current);

  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.up);
      // Pragmas can't be parameterized; version is a validated integer from
      // the literal list above, never external input.
      db.pragma(`user_version = ${migration.version}`);
    })();
  }

  return pending.length;
}
