import { getDb } from "@/lib/db";

/**
 * 教师端「学生提问」的聚合读取。
 *
 * 这是整个产品里信息量最高的信号：班级真实的困惑，没有被选择题的选项预先
 * 框定过。相应地，它也是「作业代做」唯一可见的地方 —— 见 revealedCount。
 */

export interface QuestionRow {
  id: string;
  studentId: string;
  studentNo: string;
  displayName: string;
  question: string;
  kpId: string | null;
  status: string;
  offTopic: boolean;
  revealed: boolean;
  turnCount: number;
  createdAt: number;
  mode: "legacy" | "studio";
  studioStatus: string | null;
  localPassed: boolean;
  myAttempt: string | null;
  initialCode: string | null;
  attachmentId: string | null;
  latestRun: {
    verdict?: string;
    errorType?: string;
    passedCases?: number;
    totalCases?: number;
  } | null;
  finalAnswer: string | null;
  checkpointAnswers: Record<string, string>;
  highestHintLevel: number;
  completionStatus: string | null;
}

function parseObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function listQuestions(limit = 200): QuestionRow[] {
  const rows = getDb()
    .prepare(
      `SELECT r.id, r.student_id AS studentId, s.student_no AS studentNo,
              s.display_name AS displayName, r.question, r.kp_id AS kpId,
              r.my_attempt AS myAttempt, r.initial_code AS initialCode,
              r.attachment_id AS attachmentId,
              r.status, r.off_topic AS offTopic, r.created_at AS createdAt,
              r.mode, r.studio_status AS studioStatus,
              r.workspace_state AS workspace_state,
              (r.local_passed_at IS NOT NULL) AS localPassed,
              EXISTS (SELECT 1 FROM explain_turns t
                       WHERE t.request_id = r.id AND t.kind = 'solution') AS revealed,
              (SELECT COUNT(*) FROM explain_turns t2 WHERE t2.request_id = r.id) AS turnCount,
              (SELECT e.payload FROM explain_events e
                WHERE e.request_id = r.id AND e.type = 'code_run'
                ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS latestRunPayload,
              (SELECT MAX(CAST(json_extract(e2.payload, '$.level') AS INTEGER))
                 FROM explain_events e2
                WHERE e2.request_id = r.id AND e2.type = 'hint_revealed') AS highestHintLevel,
              (SELECT t3.payload FROM explain_turns t3
                WHERE t3.request_id = r.id AND t3.kind = 'solution'
                ORDER BY t3.turn_no DESC LIMIT 1) AS solutionPayload
         FROM explain_requests r
         JOIN students s ON s.id = r.student_id
        ORDER BY r.created_at DESC
        LIMIT ?`,
    )
    .all(limit) as Array<
    Omit<
      QuestionRow,
      | "offTopic"
      | "revealed"
      | "localPassed"
      | "latestRun"
      | "finalAnswer"
      | "checkpointAnswers"
      | "highestHintLevel"
      | "completionStatus"
    > & {
      offTopic: number;
      revealed: number;
      localPassed: number;
      latestRunPayload: string | null;
      solutionPayload: string | null;
      workspace_state: string | null;
      highestHintLevel: number | null;
    }
  >;
  return rows.map((row) => {
    const latestRunPayload = parseObject(row.latestRunPayload);
    const solutionPayload = parseObject(row.solutionPayload);
    const workspaceState = parseObject(row.workspace_state);
    const answers =
      workspaceState &&
      workspaceState.answers &&
      typeof workspaceState.answers === "object" &&
      !Array.isArray(workspaceState.answers)
        ? Object.fromEntries(
            Object.entries(workspaceState.answers).filter(
              (entry): entry is [string, string] =>
                typeof entry[0] === "string" &&
                typeof entry[1] === "string" &&
                entry[1].trim().length > 0,
            ),
          )
        : {};
    const {
      latestRunPayload: _latest,
      solutionPayload: _solution,
      workspace_state: _workspaceState,
      ...rest
    } = row;
    return {
      ...rest,
      offTopic: !!row.offTopic,
      revealed: !!row.revealed,
      localPassed: !!row.localPassed,
      latestRun: latestRunPayload
        ? {
            verdict:
              typeof latestRunPayload.verdict === "string"
                ? latestRunPayload.verdict
                : undefined,
            errorType:
              typeof latestRunPayload.errorType === "string"
                ? latestRunPayload.errorType
                : undefined,
            passedCases:
              typeof latestRunPayload.passedCases === "number"
                ? latestRunPayload.passedCases
                : undefined,
            totalCases:
              typeof latestRunPayload.totalCases === "number"
                ? latestRunPayload.totalCases
                : undefined,
          }
        : null,
      finalAnswer:
        solutionPayload && typeof solutionPayload.answer === "string"
          ? solutionPayload.answer
          : null,
      checkpointAnswers: answers,
      highestHintLevel:
        typeof row.highestHintLevel === "number" ? row.highestHintLevel : 0,
      completionStatus: row.studioStatus,
    };
  });
}

export interface StudioQuestionSummary {
  total: number;
  completed: number;
  localPassed: number;
  solutionRevealed: number;
  localPassRate: number;
  completionRate: number;
  solutionRevealRate: number;
  averageHintLevel: number;
}

export function studioQuestionSummary(): StudioQuestionSummary {
  const db = getDb();
  const counts = db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(studio_status = 'completed'), 0) AS completed,
              COALESCE(SUM(local_passed_at IS NOT NULL), 0) AS localPassed,
              COALESCE(SUM(solution_revealed_at IS NOT NULL), 0) AS solutionRevealed
         FROM explain_requests
        WHERE mode = 'studio'`,
    )
    .get() as {
    total: number;
    completed: number;
    localPassed: number;
    solutionRevealed: number;
  };
  const averageHintLevel = (
    db
      .prepare(
        `SELECT COALESCE(AVG(COALESCE(h.maxLevel, 0)), 0) AS value
           FROM explain_requests r
           LEFT JOIN (
             SELECT request_id,
                    MAX(CAST(json_extract(payload, '$.level') AS REAL)) AS maxLevel
               FROM explain_events
              WHERE type = 'hint_revealed'
              GROUP BY request_id
           ) h ON h.request_id = r.id
          WHERE r.mode = 'studio'`,
      )
      .get() as { value: number }
  ).value;
  const divisor = counts.total || 1;
  return {
    ...counts,
    localPassRate: counts.localPassed / divisor,
    completionRate: counts.completed / divisor,
    solutionRevealRate: counts.solutionRevealed / divisor,
    averageHintLevel,
  };
}

export function listStudioErrorTypes(
  limit = 10,
): Array<{ errorType: string; count: number }> {
  return getDb()
    .prepare(
      `SELECT COALESCE(
                NULLIF(json_extract(e.payload, '$.errorType'), ''),
                json_extract(e.payload, '$.verdict')
              ) AS errorType,
              COUNT(*) AS count
         FROM explain_events e
         JOIN explain_requests r ON r.id = e.request_id
        WHERE r.mode = 'studio' AND e.type = 'code_run'
          AND COALESCE(
                NULLIF(json_extract(e.payload, '$.errorType'), ''),
                json_extract(e.payload, '$.verdict')
              ) IS NOT NULL
          AND COALESCE(
                NULLIF(json_extract(e.payload, '$.errorType'), ''),
                json_extract(e.payload, '$.verdict')
              ) != 'AC'
        GROUP BY errorType
        ORDER BY count DESC, errorType
        LIMIT ?`,
    )
    .all(limit) as Array<{ errorType: string; count: number }>;
}

export function listStudioDifficultKnowledgePoints(
  limit = 10,
): Array<{ kpId: string; sessionCount: number; studentCount: number }> {
  return getDb()
    .prepare(
      `WITH latest_code AS (
         SELECT request_id,
                json_extract(payload, '$.verdict') AS verdict
           FROM (
             SELECT e.*,
                    ROW_NUMBER() OVER (
                      PARTITION BY e.request_id
                      ORDER BY e.created_at DESC, e.id DESC
                    ) AS rn
               FROM explain_events e
              WHERE e.type = 'code_run'
           )
          WHERE rn = 1
       ),
       hint_levels AS (
         SELECT request_id,
                MAX(CAST(json_extract(payload, '$.level') AS INTEGER)) AS maxLevel
           FROM explain_events
          WHERE type = 'hint_revealed'
          GROUP BY request_id
       ),
       difficult_sessions AS (
         SELECT r.id, r.student_id, r.related_kp_ids
           FROM explain_requests r
           LEFT JOIN latest_code lc ON lc.request_id = r.id
           LEFT JOIN hint_levels h ON h.request_id = r.id
          WHERE r.mode = 'studio'
            AND r.related_kp_ids IS NOT NULL
            AND (
              COALESCE(h.maxLevel, 0) >= 2
              OR (
                r.solution_revealed_at IS NOT NULL
                AND (
                  r.local_passed_at IS NULL
                  OR r.solution_revealed_at < r.local_passed_at
                )
              )
              OR (lc.verdict IS NOT NULL AND lc.verdict != 'AC')
              OR r.studio_status = 'failed'
              OR (
                r.studio_status != 'completed'
                AND r.created_at < ?
              )
            )
       )
       SELECT json_each.value AS kpId,
              COUNT(DISTINCT difficult_sessions.id) AS sessionCount,
              COUNT(DISTINCT difficult_sessions.student_id) AS studentCount
         FROM difficult_sessions,
              json_each(COALESCE(difficult_sessions.related_kp_ids, '[]'))
        GROUP BY json_each.value
        ORDER BY sessionCount DESC, studentCount DESC, json_each.value
        LIMIT ?`,
    )
    .all(Date.now() - 24 * 60 * 60 * 1000, limit) as Array<{
    kpId: string;
    sessionCount: number;
    studentCount: number;
  }>;
}

/**
 * 班级困惑热词。用 SQLite 的 json_each 展开 topics 数组即可 —— 这个数据量
 * 下单独建一张 topic 索引表没有收益。
 */
export function listHotTopics(
  limit = 20,
): Array<{ topic: string; count: number }> {
  return getDb()
    .prepare(
      `SELECT value AS topic, COUNT(*) AS count
         FROM explain_requests, json_each(explain_requests.topics)
        WHERE explain_requests.topics IS NOT NULL
        GROUP BY value
        ORDER BY count DESC, topic
        LIMIT ?`,
    )
    .all(limit) as Array<{ topic: string; count: number }>;
}

export interface QuestionSummary {
  total: number;
  /** Asked and stopped at the explanation — the healthy pattern. */
  explainOnly: number;
  /** Went on to reveal the full worked solution. */
  revealed: number;
  recent7d: number;
}

/**
 * The one pair of numbers that makes homework-laundering legible without a
 * teacher reading 200 questions. A high `revealed` share is the signal.
 */
export function questionSummary(): QuestionSummary {
  const db = getDb();
  const total = (
    db.prepare("SELECT COUNT(*) AS n FROM explain_requests").get() as {
      n: number;
    }
  ).n;
  const revealed = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT request_id) AS n FROM explain_turns WHERE kind = 'solution'`,
      )
      .get() as { n: number }
  ).n;
  const recent7d = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM explain_requests WHERE created_at > ?",
      )
      .get(Date.now() - 7 * 24 * 60 * 60 * 1000) as { n: number }
  ).n;
  return { total, explainOnly: total - revealed, revealed, recent7d };
}

/** Per-student rollup, so "this one always jumps straight to the answer" is one sort away. */
export function listStudentQuestionStats(): Array<{
  studentNo: string;
  displayName: string;
  asked: number;
  revealed: number;
}> {
  return getDb()
    .prepare(
      `SELECT s.student_no AS studentNo, s.display_name AS displayName,
              COUNT(r.id) AS asked,
              COALESCE(SUM(EXISTS (SELECT 1 FROM explain_turns t
                                    WHERE t.request_id = r.id AND t.kind = 'solution')), 0) AS revealed
         FROM students s
         JOIN explain_requests r ON r.student_id = s.id
        GROUP BY s.id
        ORDER BY revealed DESC, asked DESC`,
    )
    .all() as Array<{
    studentNo: string;
    displayName: string;
    asked: number;
    revealed: number;
  }>;
}
