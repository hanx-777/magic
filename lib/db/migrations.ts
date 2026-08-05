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
  {
    version: 12,
    name: "structured_knowledge_taxonomy",
    up: `
      CREATE TABLE course_modules (
        id           TEXT PRIMARY KEY,
        title        TEXT NOT NULL,
        description  TEXT NOT NULL,
        aliases      TEXT NOT NULL,
        sort_order   INTEGER NOT NULL,
        status       TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
        UNIQUE (title)
      );

      CREATE TABLE knowledge_concepts (
        id                  TEXT PRIMARY KEY,
        title               TEXT NOT NULL,
        description         TEXT NOT NULL,
        module_id           TEXT NOT NULL REFERENCES course_modules(id) ON DELETE RESTRICT,
        difficulty          INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
        learning_objectives TEXT NOT NULL,
        aliases             TEXT NOT NULL,
        status              TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
        version             INTEGER NOT NULL,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL,
        UNIQUE (module_id, title)
      );
      CREATE INDEX idx_kc_module ON knowledge_concepts(module_id, status, difficulty);

      CREATE TABLE concept_prerequisites (
        concept_id       TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        prerequisite_id  TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        PRIMARY KEY (concept_id, prerequisite_id),
        CHECK (concept_id != prerequisite_id)
      );
      CREATE INDEX idx_cp_prerequisite ON concept_prerequisites(prerequisite_id);

      CREATE TABLE knowledge_point_concepts (
        kp_id       TEXT NOT NULL REFERENCES knowledge_points(id) ON DELETE RESTRICT,
        concept_id  TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (kp_id, concept_id)
      );
      CREATE INDEX idx_kpc_concept ON knowledge_point_concepts(concept_id);

      CREATE TABLE assessment_concept_tags (
        kp_id                TEXT NOT NULL REFERENCES knowledge_points(id) ON DELETE RESTRICT,
        assessment_type      TEXT NOT NULL CHECK (assessment_type IN ('concept_question','code_exercise')),
        assessment_id        TEXT NOT NULL,
        concept_id           TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        weight               REAL NOT NULL CHECK (weight > 0),
        evidence_type        TEXT NOT NULL CHECK (evidence_type IN ('recall','comprehension','application','analysis','debugging')),
        expected_difficulty  INTEGER NOT NULL CHECK (expected_difficulty BETWEEN 1 AND 5),
        PRIMARY KEY (kp_id, assessment_type, assessment_id, concept_id)
      );
      CREATE INDEX idx_act_concept ON assessment_concept_tags(concept_id);
      CREATE INDEX idx_act_assessment ON assessment_concept_tags(kp_id, assessment_type, assessment_id);

      CREATE TABLE error_taxonomy (
        id          TEXT PRIMARY KEY,
        title       TEXT NOT NULL,
        description TEXT NOT NULL,
        status      TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
        version     INTEGER NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      CREATE TABLE error_concept_mappings (
        error_id    TEXT NOT NULL REFERENCES error_taxonomy(id) ON DELETE RESTRICT,
        concept_id  TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        PRIMARY KEY (error_id, concept_id)
      );
      CREATE INDEX idx_ecm_concept ON error_concept_mappings(concept_id);
    `,
  },
  {
    version: 13,
    name: "course_knowledge_base_and_evidence",
    up: `
      CREATE TABLE source_records (
        id                      TEXT PRIMARY KEY,
        title                   TEXT NOT NULL,
        author_or_organization  TEXT,
        edition                 TEXT,
        publisher               TEXT,
        year                    INTEGER,
        chapter                 TEXT,
        section                 TEXT,
        page_start              INTEGER,
        page_end                INTEGER,
        source_type             TEXT NOT NULL CHECK (source_type IN ('textbook_excerpt','teacher_material','course_standard','organization_material','open_education_resource','demo')),
        copyright_status        TEXT NOT NULL CHECK (copyright_status IN ('unknown','team_owned','licensed','open','public_domain','permission_granted')),
        review_status           TEXT NOT NULL CHECK (review_status IN ('draft','pending_review','approved','published','archived')),
        reviewer                TEXT,
        imported_at             INTEGER NOT NULL,
        updated_at              INTEGER NOT NULL,
        version                 INTEGER NOT NULL,
        current_revision_id     TEXT,
        published_revision_id   TEXT,
        archived_at             INTEGER,
        document_checksum       TEXT NOT NULL UNIQUE,
        CHECK (page_start IS NULL OR page_start > 0),
        CHECK (page_end IS NULL OR page_end >= page_start)
      );
      CREATE INDEX idx_sr_status ON source_records(review_status, updated_at DESC);
      CREATE INDEX idx_sr_type ON source_records(source_type, copyright_status);

      CREATE TABLE source_revisions (
        id                TEXT PRIMARY KEY,
        source_id         TEXT NOT NULL REFERENCES source_records(id) ON DELETE RESTRICT,
        version           INTEGER NOT NULL,
        content           TEXT NOT NULL,
        content_checksum  TEXT NOT NULL,
        status            TEXT NOT NULL CHECK (status IN ('draft','pending_review','approved','published','superseded')),
        created_at        INTEGER NOT NULL,
        reviewed_at       INTEGER,
        published_at      INTEGER,
        UNIQUE (source_id, version)
      );
      CREATE INDEX idx_srev_source ON source_revisions(source_id, version DESC);
      CREATE UNIQUE INDEX idx_srev_checksum ON source_revisions(source_id, content_checksum);

      CREATE TABLE knowledge_chunks (
        id                TEXT PRIMARY KEY,
        source_id         TEXT NOT NULL REFERENCES source_records(id) ON DELETE RESTRICT,
        revision_id       TEXT NOT NULL REFERENCES source_revisions(id) ON DELETE RESTRICT,
        text              TEXT NOT NULL,
        heading_path      TEXT NOT NULL,
        token_count       INTEGER NOT NULL,
        checksum          TEXT NOT NULL,
        embedding_status  TEXT NOT NULL CHECK (embedding_status IN ('not_requested','pending','embedded','failed')),
        version           INTEGER NOT NULL,
        is_current        INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0,1)),
        created_at        INTEGER NOT NULL,
        UNIQUE (revision_id, checksum)
      );
      CREATE INDEX idx_kchunk_source ON knowledge_chunks(source_id, is_current);
      CREATE INDEX idx_kchunk_checksum ON knowledge_chunks(checksum);

      CREATE TABLE knowledge_chunk_concepts (
        chunk_id    TEXT NOT NULL REFERENCES knowledge_chunks(id) ON DELETE RESTRICT,
        concept_id  TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        PRIMARY KEY (chunk_id, concept_id)
      );
      CREATE INDEX idx_kcc_concept ON knowledge_chunk_concepts(concept_id);

      CREATE VIRTUAL TABLE knowledge_chunk_fts USING fts5(
        chunk_id UNINDEXED,
        source_id UNINDEXED,
        revision_id UNINDEXED,
        text,
        heading_path,
        tokenize = 'trigram'
      );

      CREATE TABLE evidence_bundles (
        id          TEXT PRIMARY KEY,
        purpose     TEXT NOT NULL CHECK (purpose IN ('kp_generation','concept_analysis','teacher_advice','exercise_explain','exercise_solution','exercise_followup','code_diagnosis')),
        query       TEXT NOT NULL,
        status      TEXT NOT NULL CHECK (status IN ('sufficient','insufficient')),
        created_at  INTEGER NOT NULL
      );

      CREATE TABLE evidence_source_items (
        bundle_id   TEXT NOT NULL REFERENCES evidence_bundles(id) ON DELETE RESTRICT,
        label       TEXT NOT NULL,
        chunk_id    TEXT NOT NULL REFERENCES knowledge_chunks(id) ON DELETE RESTRICT,
        source_id   TEXT NOT NULL REFERENCES source_records(id) ON DELETE RESTRICT,
        score       REAL NOT NULL,
        excerpt     TEXT NOT NULL,
        metadata    TEXT NOT NULL,
        concept_ids TEXT NOT NULL,
        PRIMARY KEY (bundle_id, label),
        UNIQUE (bundle_id, chunk_id)
      );
      CREATE INDEX idx_esi_chunk ON evidence_source_items(chunk_id);

      CREATE TABLE evidence_execution_items (
        bundle_id  TEXT NOT NULL REFERENCES evidence_bundles(id) ON DELETE RESTRICT,
        label      TEXT NOT NULL,
        summary    TEXT NOT NULL,
        payload    TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (bundle_id, label)
      );

      ALTER TABLE generation_tasks ADD COLUMN evidence_bundle_id TEXT REFERENCES evidence_bundles(id) ON DELETE SET NULL;
      ALTER TABLE knowledge_points ADD COLUMN attribution TEXT CHECK (attribution IS NULL OR attribution IN ('legacy','model_generated','teacher_authored','teacher_modified'));
      ALTER TABLE knowledge_points ADD COLUMN evidence_bundle_id TEXT REFERENCES evidence_bundles(id) ON DELETE SET NULL;
      ALTER TABLE knowledge_points ADD COLUMN generation_task_id TEXT REFERENCES generation_tasks(id) ON DELETE SET NULL;
      ALTER TABLE explain_turns ADD COLUMN evidence_bundle_id TEXT REFERENCES evidence_bundles(id) ON DELETE SET NULL;
      ALTER TABLE explain_artifacts ADD COLUMN evidence_bundle_id TEXT REFERENCES evidence_bundles(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 14,
    name: "explainable_knowledge_tracking",
    up: `
      CREATE TABLE learning_evidence_events (
        id                   TEXT PRIMARY KEY,
        student_id           TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        concept_id           TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        source_type          TEXT NOT NULL CHECK (source_type IN (
          'knowledge_point','concept_answer','code_submission','explain_event','system_review'
        )),
        source_id            TEXT NOT NULL,
        event_type           TEXT NOT NULL CHECK (event_type IN (
          'lecture_started','lecture_completed','concept_attempt','code_submission',
          'code_test_passed','code_test_failed','hint_viewed','solution_viewed',
          'error_attributed','review_completed'
        )),
        correctness          INTEGER CHECK (correctness IS NULL OR correctness IN (0,1)),
        score                REAL CHECK (score IS NULL OR (score >= 0 AND score <= 1)),
        difficulty           INTEGER CHECK (difficulty IS NULL OR difficulty BETWEEN 1 AND 5),
        independence_level   TEXT NOT NULL CHECK (independence_level IN (
          'independent','hint_1','hint_2','hint_3_plus','solution_exposed','unknown'
        )),
        occurred_at          INTEGER NOT NULL,
        metadata             TEXT NOT NULL CHECK (json_valid(metadata)),
        idempotency_key      TEXT NOT NULL,
        created_at           INTEGER NOT NULL,
        UNIQUE (student_id, idempotency_key)
      );
      CREATE INDEX idx_lee_student_concept
        ON learning_evidence_events(student_id, concept_id, occurred_at, id);
      CREATE INDEX idx_lee_source
        ON learning_evidence_events(source_type, source_id);

      CREATE TABLE concept_mastery_states (
        student_id          TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        concept_id          TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        mastery             REAL NOT NULL CHECK (mastery >= 0 AND mastery <= 100),
        confidence          REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        evidence_count      INTEGER NOT NULL CHECK (evidence_count >= 0),
        status              TEXT NOT NULL CHECK (status IN (
          'unstarted','learning','weak','proficient','mastered'
        )),
        last_evidence_at    INTEGER,
        updated_at          INTEGER NOT NULL,
        version             INTEGER NOT NULL CHECK (version >= 1),
        algorithm_version   TEXT NOT NULL,
        PRIMARY KEY (student_id, concept_id)
      );
      CREATE INDEX idx_cms_concept_status
        ON concept_mastery_states(concept_id, status, mastery);

      CREATE TABLE mastery_change_logs (
        id                   TEXT PRIMARY KEY,
        student_id           TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        concept_id           TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        evidence_event_id    TEXT NOT NULL REFERENCES learning_evidence_events(id) ON DELETE RESTRICT,
        before_mastery       REAL NOT NULL CHECK (before_mastery >= 0 AND before_mastery <= 100),
        after_mastery        REAL NOT NULL CHECK (after_mastery >= 0 AND after_mastery <= 100),
        before_confidence    REAL NOT NULL CHECK (before_confidence >= 0 AND before_confidence <= 1),
        after_confidence     REAL NOT NULL CHECK (after_confidence >= 0 AND after_confidence <= 1),
        before_status        TEXT NOT NULL CHECK (before_status IN ('unstarted','learning','weak','proficient','mastered')),
        after_status         TEXT NOT NULL CHECK (after_status IN ('unstarted','learning','weak','proficient','mastered')),
        reason_code           TEXT NOT NULL,
        algorithm_version    TEXT NOT NULL,
        occurred_at          INTEGER NOT NULL,
        created_at           INTEGER NOT NULL,
        UNIQUE (student_id, concept_id, evidence_event_id, algorithm_version)
      );
      CREATE INDEX idx_mcl_student_concept
        ON mastery_change_logs(student_id, concept_id, occurred_at, id);

      CREATE TABLE knowledge_tracking_backfill_runs (
        id                  TEXT PRIMARY KEY,
        scope               TEXT NOT NULL,
        source_version      TEXT NOT NULL,
        algorithm_version   TEXT NOT NULL,
        status              TEXT NOT NULL CHECK (status IN ('running','completed','failed')),
        started_at          INTEGER NOT NULL,
        completed_at        INTEGER,
        events_created      INTEGER NOT NULL DEFAULT 0 CHECK (events_created >= 0),
        unmapped_count      INTEGER NOT NULL DEFAULT 0 CHECK (unmapped_count >= 0),
        error_message       TEXT
      );

      CREATE TABLE knowledge_tracking_unmapped_records (
        id                   TEXT PRIMARY KEY,
        student_id           TEXT REFERENCES students(id) ON DELETE RESTRICT,
        source_type          TEXT NOT NULL,
        source_id            TEXT NOT NULL,
        reason_code          TEXT NOT NULL,
        details              TEXT NOT NULL CHECK (json_valid(details)),
        idempotency_key      TEXT NOT NULL UNIQUE,
        created_at           INTEGER NOT NULL,
        resolved_at          INTEGER
      );
      CREATE INDEX idx_ktur_source
        ON knowledge_tracking_unmapped_records(source_type, source_id, resolved_at);
    `,
  },
  {
    version: 15,
    name: "execution_attribution_and_learning_actions",
    up: `
      CREATE TABLE error_attributions (
        id                    TEXT PRIMARY KEY,
        submission_id         TEXT NOT NULL REFERENCES code_submissions(id) ON DELETE RESTRICT,
        student_id            TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        error_code            TEXT NOT NULL REFERENCES error_taxonomy(id) ON DELETE RESTRICT,
        concept_id            TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        confidence            REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        evidence              TEXT NOT NULL CHECK (json_valid(evidence)),
        evidence_bundle_id    TEXT REFERENCES evidence_bundles(id) ON DELETE RESTRICT,
        evidence_references   TEXT NOT NULL CHECK (json_valid(evidence_references)),
        source                TEXT NOT NULL CHECK (source IN ('deterministic','rule','llm','teacher')),
        explanation           TEXT NOT NULL,
        status                TEXT NOT NULL CHECK (status IN ('proposed','active','superseded','rejected')),
        supersedes_id         TEXT REFERENCES error_attributions(id) ON DELETE RESTRICT,
        created_at            INTEGER NOT NULL,
        reviewed_at           INTEGER,
        reviewer              TEXT,
        version               INTEGER NOT NULL CHECK (version >= 1)
      );
      CREATE INDEX idx_ea_submission ON error_attributions(submission_id, created_at);
      CREATE INDEX idx_ea_student_concept ON error_attributions(student_id, concept_id, created_at);
      CREATE UNIQUE INDEX idx_ea_one_active_submission
        ON error_attributions(submission_id)
        WHERE status = 'active';

      CREATE TABLE error_attribution_secondary_concepts (
        attribution_id  TEXT NOT NULL REFERENCES error_attributions(id) ON DELETE RESTRICT,
        concept_id      TEXT NOT NULL REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        sort_order      INTEGER NOT NULL CHECK (sort_order >= 0),
        PRIMARY KEY (attribution_id, concept_id)
      );

      CREATE TABLE error_attribution_feedback (
        attribution_id  TEXT NOT NULL REFERENCES error_attributions(id) ON DELETE RESTRICT,
        student_id      TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        feedback_type   TEXT NOT NULL CHECK (feedback_type IN ('inaccurate')),
        note            TEXT,
        created_at      INTEGER NOT NULL,
        PRIMARY KEY (attribution_id, student_id)
      );

      ALTER TABLE learning_evidence_events
        ADD COLUMN error_attribution_id TEXT REFERENCES error_attributions(id) ON DELETE RESTRICT;
      CREATE INDEX idx_lee_attribution ON learning_evidence_events(error_attribution_id);

      CREATE TABLE next_learning_action_sets (
        id              TEXT PRIMARY KEY,
        student_id      TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        submission_id   TEXT NOT NULL REFERENCES code_submissions(id) ON DELETE RESTRICT,
        attribution_id  TEXT REFERENCES error_attributions(id) ON DELETE RESTRICT,
        input_snapshot  TEXT NOT NULL CHECK (json_valid(input_snapshot)),
        created_at      INTEGER NOT NULL,
        status          TEXT NOT NULL CHECK (status IN ('active','superseded','completed'))
      );
      CREATE INDEX idx_nlas_student ON next_learning_action_sets(student_id, created_at DESC);

      CREATE TABLE next_learning_actions (
        set_id            TEXT NOT NULL REFERENCES next_learning_action_sets(id) ON DELETE RESTRICT,
        rank              INTEGER NOT NULL CHECK (rank BETWEEN 0 AND 2),
        action_type       TEXT NOT NULL CHECK (action_type IN (
          'review-lecture','concept-check','guided-example','easier-code-task',
          'similar-code-task','prerequisite-review','spaced-review','ask-teacher'
        )),
        target_kp_id      TEXT,
        target_concept_id TEXT REFERENCES knowledge_concepts(id) ON DELETE RESTRICT,
        reason_code       TEXT NOT NULL,
        why               TEXT NOT NULL,
        href              TEXT,
        status             TEXT NOT NULL CHECK (status IN ('active','completed','dismissed')),
        completed_at      INTEGER,
        PRIMARY KEY (set_id, rank)
      );
    `,
  },
  {
    version: 16,
    name: "persist_submission_evidence_and_action_modules",
    up: `
      ALTER TABLE code_submissions
        ADD COLUMN evidence_bundle_id TEXT REFERENCES evidence_bundles(id) ON DELETE RESTRICT;
      CREATE INDEX idx_cs_evidence_bundle ON code_submissions(evidence_bundle_id);

      ALTER TABLE evidence_source_items
        ADD COLUMN heading_path TEXT NOT NULL DEFAULT '[]'
          CHECK (json_valid(heading_path));
      UPDATE evidence_source_items
         SET heading_path = COALESCE(
           (SELECT kc.heading_path
              FROM knowledge_chunks kc
             WHERE kc.id = evidence_source_items.chunk_id),
           '[]'
         );

      ALTER TABLE next_learning_actions
        ADD COLUMN target_module TEXT NOT NULL DEFAULT 'lecture'
          CHECK (target_module IN ('lecture','concept-check','exercise'));
      UPDATE next_learning_actions
         SET target_module = CASE action_type
           WHEN 'concept-check' THEN 'concept-check'
           WHEN 'easier-code-task' THEN 'exercise'
           WHEN 'similar-code-task' THEN 'exercise'
           ELSE 'lecture'
         END;
    `,
  },
  {
    version: 17,
    name: "user_accounts",
    up: `
      CREATE TABLE user_accounts (
        id            TEXT PRIMARY KEY,
        username      TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT,
        role          TEXT NOT NULL CHECK (role IN ('teacher','student')),
        student_id    TEXT UNIQUE REFERENCES students(id) ON DELETE RESTRICT,
        disabled_at   INTEGER,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        last_login_at INTEGER,
        CHECK (
          (role = 'student' AND student_id IS NOT NULL)
          OR (role = 'teacher' AND student_id IS NULL)
        )
      );
      CREATE INDEX idx_user_accounts_role
        ON user_accounts(role, disabled_at);
    `,
  },
  {
    version: 18,
    name: "registration_sessions_and_login_limits",
    up: `
      CREATE TABLE auth_sessions (
        id            TEXT PRIMARY KEY,
        account_id    TEXT NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
        token_hash    TEXT NOT NULL UNIQUE,
        created_at    INTEGER NOT NULL,
        expires_at    INTEGER NOT NULL,
        last_seen_at  INTEGER NOT NULL,
        revoked_at    INTEGER,
        user_agent    TEXT,
        ip_address    TEXT
      );
      CREATE INDEX idx_auth_sessions_account
        ON auth_sessions(account_id, revoked_at, expires_at);
      CREATE INDEX idx_auth_sessions_expiry
        ON auth_sessions(expires_at);

      CREATE TABLE registration_invites (
        id            TEXT PRIMARY KEY,
        student_id    TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
        created_by    TEXT NOT NULL REFERENCES user_accounts(id) ON DELETE RESTRICT,
        code_hash     TEXT NOT NULL UNIQUE,
        created_at    INTEGER NOT NULL,
        expires_at    INTEGER NOT NULL,
        consumed_at   INTEGER
      );
      CREATE INDEX idx_registration_invites_student
        ON registration_invites(student_id, consumed_at, expires_at);

      CREATE TABLE auth_login_attempts (
        attempt_key     TEXT PRIMARY KEY,
        failure_count   INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
        first_failed_at INTEGER NOT NULL,
        locked_until    INTEGER,
        updated_at      INTEGER NOT NULL
      );
    `,
  },
  {
    version: 19,
    name: "reset_legacy_credentials_for_database_accounts",
    up: `
      -- Reset authentication credentials only. Student rows and all learning
      -- records remain so they can be rebound through a new invite.
      DELETE FROM registration_invites;
      DELETE FROM auth_sessions;
      DELETE FROM auth_login_attempts;
      DELETE FROM user_accounts;
      DELETE FROM app_secrets WHERE name = 'session_secret';
    `,
  },
  {
    version: 20,
    name: "lecture_tts_audio_assets",
    up: `
      -- One globally selected publishing configuration. Credentials remain in
      -- server environment variables and are never persisted here.
      CREATE TABLE app_tts_settings (
        id          INTEGER PRIMARY KEY CHECK (id = 1),
        provider_id TEXT NOT NULL,
        model_id    TEXT NOT NULL,
        voice       TEXT NOT NULL,
        speed       REAL NOT NULL CHECK (speed >= 0.25 AND speed <= 4),
        updated_by  TEXT REFERENCES user_accounts(id) ON DELETE RESTRICT,
        updated_at  INTEGER NOT NULL
      );

      -- Audio is a versioned, immutable-by-content asset. The JSON lecture
      -- stores only audioId; historical assets remain readable after a later
      -- republish changes the text or TTS configuration.
      CREATE TABLE lecture_audio_assets (
        id           TEXT PRIMARY KEY,
        kp_id        TEXT NOT NULL REFERENCES knowledge_points(id) ON DELETE RESTRICT,
        kp_version   INTEGER NOT NULL,
        deck_type    TEXT NOT NULL CHECK (deck_type IN ('student','teacher')),
        scene_id     TEXT NOT NULL,
        action_id    TEXT NOT NULL,
        text_checksum TEXT NOT NULL,
        provider_id  TEXT NOT NULL,
        model_id     TEXT NOT NULL,
        voice        TEXT NOT NULL,
        speed        REAL NOT NULL CHECK (speed >= 0.25 AND speed <= 4),
        format       TEXT,
        audio        BLOB,
        status       TEXT NOT NULL CHECK (status IN ('pending','ready','failed')),
        error        TEXT,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL,
        UNIQUE (kp_id, kp_version, deck_type, scene_id, action_id,
                text_checksum, provider_id, model_id, voice, speed)
      );
      CREATE INDEX idx_lecture_audio_kp
        ON lecture_audio_assets(kp_id, kp_version, deck_type);
      CREATE INDEX idx_lecture_audio_status
        ON lecture_audio_assets(status, updated_at);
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
