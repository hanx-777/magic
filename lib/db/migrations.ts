import type DatabaseType from "better-sqlite3";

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
    name: "knowledge_points",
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
    name: "students_and_progress",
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
    name: "app_secrets_soft_delete_idempotency",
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
  {
    version: 4,
    name: "explain_requests_and_topic_requests",
    up: `
      -- 习题讲解：学生自带题目的一次提问。行在调用模型之前就写入，所以
      -- 模型失败也留下「有学生问过这个」的记录 —— 这条记录本身就是教师端
      -- 最有价值的信号，与模型答没答出来无关。
      CREATE TABLE explain_requests (
        id             TEXT PRIMARY KEY,
        student_id     TEXT NOT NULL REFERENCES students(id),
        -- 提问发起时学生所在的知识点页。刻意不加外键：它记录的是「站在哪一页」
        -- 这个事实，归档一个知识点不应该阻断历史提问的写入或读取。
        kp_id          TEXT,
        question       TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 4000),
        my_attempt     TEXT CHECK (my_attempt IS NULL OR length(my_attempt) <= 2000),
        subject        TEXT CHECK (subject IS NULL OR length(subject) <= 40),
        status         TEXT NOT NULL CHECK (status IN ('pending','answered','failed')),
        -- JSON 数组。教师端用 json_each 聚合成「班级困惑热词」，这个数据量下
        -- 单独建索引表没有收益。
        topics         TEXT,
        -- JSON 数组，服务端已按当前已发布知识点校验过，未知 id 被丢弃。
        related_kp_ids TEXT,
        off_topic      INTEGER NOT NULL DEFAULT 0,
        client_id      TEXT,
        created_at     INTEGER NOT NULL,
        updated_at     INTEGER NOT NULL
      );
      CREATE INDEX idx_er_student ON explain_requests(student_id, created_at DESC);
      CREATE INDEX idx_er_created ON explain_requests(created_at DESC);
      CREATE UNIQUE INDEX idx_er_client ON explain_requests(client_id)
        WHERE client_id IS NOT NULL;

      -- 一次提问下的每一轮模型输出。分表而不是在主表上开三列，是为了以后
      -- 要做多轮追问时不必改表结构；轮数上限在路由里强制。
      CREATE TABLE explain_turns (
        id          TEXT PRIMARY KEY,
        request_id  TEXT NOT NULL REFERENCES explain_requests(id),
        turn_no     INTEGER NOT NULL,
        kind        TEXT NOT NULL CHECK (kind IN ('explain','solution','followup')),
        ask         TEXT CHECK (ask IS NULL OR length(ask) <= 300),
        payload     TEXT NOT NULL,
        model       TEXT,
        created_at  INTEGER NOT NULL,
        UNIQUE (request_id, turn_no)
      );
      CREATE INDEX idx_et_request ON explain_turns(request_id, turn_no);

      -- 知识点点播：一个「话题」一行，不是「一次提交」一行。topic_key 是
      -- 归一化去重键，让「二叉树 遍历」和「二叉树遍历」落到同一行 —— 教师
      -- 看到的应该是需求，不是噪音。
      CREATE TABLE topic_requests (
        id            TEXT PRIMARY KEY,
        topic_key     TEXT NOT NULL UNIQUE,
        topic         TEXT NOT NULL CHECK (length(topic) BETWEEN 2 AND 60),
        status        TEXT NOT NULL
                      CHECK (status IN ('open','planned','generating','published','declined','merged')),
        kp_id         TEXT,
        merged_into   TEXT REFERENCES topic_requests(id),
        decline_note  TEXT CHECK (decline_note IS NULL OR length(decline_note) <= 200),
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
      CREATE INDEX idx_tr_status ON topic_requests(status, updated_at DESC);

      -- 复合主键 = 「一人一票」是表级事实，连点两下也无法把需求刷高。
      -- 票数不物化：合并时票行被改指到目标行，COUNT(*) 因此始终准确。
      CREATE TABLE topic_request_votes (
        request_id   TEXT NOT NULL REFERENCES topic_requests(id),
        student_id   TEXT NOT NULL REFERENCES students(id),
        note         TEXT CHECK (note IS NULL OR length(note) <= 200),
        created_at   INTEGER NOT NULL,
        PRIMARY KEY (request_id, student_id)
      );
      CREATE INDEX idx_trv_student ON topic_request_votes(student_id);
    `,
  },
  {
    version: 5,
    name: "generation_tasks",
    up: `
      -- Task-ifies /api/kp/generate (P3): a single request used to block
      -- for the whole 2.5-5 minute, 3-5-real-LLM-call pipeline with no way
      -- to see progress, refresh, or cancel. Now the route creates this row
      -- and returns immediately; the pipeline runs in the background (this
      -- is a single persistent Node process, not serverless, so an
      -- un-awaited promise can keep running after the response is sent) and
      -- writes its progress here for /teach to poll.
      CREATE TABLE generation_tasks (
        id            TEXT PRIMARY KEY,
        status        TEXT NOT NULL CHECK (status IN ('pending','running','succeeded','failed','cancelled')),
        -- Which pipeline stage is currently running/just finished — surfaced
        -- to the teacher instead of one static "生成中…" for the whole
        -- 2.5-5 minutes.
        stage         TEXT NOT NULL CHECK (stage IN ('kp-author','lecture-decks','done')),
        topic         TEXT NOT NULL,
        module         TEXT,
        difficulty_hint TEXT,
        -- Staged persistence: filled in as soon as kp-author succeeds, so a
        -- lecture-deck failure (or a cancel) after that point doesn't lose
        -- the already-generated explanation/conceptCheck/exercise — the
        -- same "partial content survives a partial failure" principle as
        -- generateLectureDecks degrading to an empty deck rather than
        -- failing the whole knowledge point.
        partial_result TEXT,
        result        TEXT,
        error         TEXT,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
      CREATE INDEX idx_gt_status ON generation_tasks(status, updated_at DESC);
    `,
  },
  {
    version: 6,
    name: "interactive_explain_studio",
    up: `
      CREATE TABLE explain_attachments (
        id          TEXT PRIMARY KEY,
        student_id  TEXT NOT NULL REFERENCES students(id),
        file_path   TEXT NOT NULL,
        mime_type   TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
        size_bytes  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX idx_ea_expiry ON explain_attachments(expires_at);
      CREATE INDEX idx_ea_student ON explain_attachments(student_id, created_at DESC);

      ALTER TABLE explain_requests ADD COLUMN mode TEXT NOT NULL DEFAULT 'legacy'
        CHECK (mode IN ('legacy','studio'));
      ALTER TABLE explain_requests ADD COLUMN studio_status TEXT
        CHECK (studio_status IS NULL OR studio_status IN ('pending','analyzing','ready','failed','completed'));
      ALTER TABLE explain_requests ADD COLUMN problem_kind TEXT
        CHECK (problem_kind IS NULL OR problem_kind IN ('programming','algorithm','calculation','concept','mixed'));
      ALTER TABLE explain_requests ADD COLUMN initial_code TEXT;
      ALTER TABLE explain_requests ADD COLUMN attachment_id TEXT REFERENCES explain_attachments(id);
      ALTER TABLE explain_requests ADD COLUMN independent_passed_at INTEGER;
      ALTER TABLE explain_requests ADD COLUMN solution_revealed_at INTEGER;

      CREATE TABLE explain_artifacts (
        request_id  TEXT NOT NULL REFERENCES explain_requests(id),
        kind        TEXT NOT NULL CHECK (kind IN ('intake','plan','review','solution')),
        payload     TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (request_id, kind)
      );

      CREATE TABLE explain_events (
        id          TEXT PRIMARY KEY,
        request_id  TEXT NOT NULL REFERENCES explain_requests(id),
        student_id  TEXT NOT NULL REFERENCES students(id),
        type        TEXT NOT NULL CHECK (type IN (
          'checkpoint_completed','hint_revealed','code_run','validation_passed',
          'trace_completed','solution_revealed'
        )),
        payload     TEXT NOT NULL,
        client_id   TEXT,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX idx_ee_request ON explain_events(request_id, created_at);
      CREATE INDEX idx_ee_student ON explain_events(student_id, created_at DESC);
      CREATE UNIQUE INDEX idx_ee_client ON explain_events(request_id, client_id)
        WHERE client_id IS NOT NULL;
    `,
  },
  {
    version: 7,
    name: "explain_analysis_generations",
    up: `
      ALTER TABLE explain_requests ADD COLUMN analysis_generation INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE explain_requests ADD COLUMN analysis_started_at INTEGER;
      ALTER TABLE explain_requests ADD COLUMN workspace_state TEXT;
    `,
  },
  {
    version: 8,
    name: "explain_turn_claims",
    up: `
      ALTER TABLE explain_turns ADD COLUMN client_id TEXT;
      CREATE UNIQUE INDEX idx_et_client ON explain_turns(request_id, client_id)
        WHERE client_id IS NOT NULL;

      CREATE TABLE explain_turn_claims (
        id          TEXT PRIMARY KEY,
        request_id  TEXT NOT NULL REFERENCES explain_requests(id),
        kind        TEXT NOT NULL CHECK (kind IN ('solution','followup')),
        client_id   TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        UNIQUE (request_id, client_id)
      );
      CREATE UNIQUE INDEX idx_etc_solution ON explain_turn_claims(request_id)
        WHERE kind = 'solution';
      CREATE INDEX idx_etc_created ON explain_turn_claims(created_at);
    `,
  },
  {
    version: 9,
    name: "scope_explain_client_ids",
    up: `
      DROP INDEX idx_er_client;
      CREATE UNIQUE INDEX idx_er_student_client
        ON explain_requests(student_id, client_id)
        WHERE client_id IS NOT NULL;
    `,
  },
  {
    version: 10,
    name: "version_explain_workspace",
    up: `
      ALTER TABLE explain_requests ADD COLUMN workspace_revision INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 11,
    name: "local_studio_pass_metric",
    up: `
      ALTER TABLE explain_requests ADD COLUMN local_passed_at INTEGER;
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

  const current = db.pragma("user_version", { simple: true }) as number;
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
