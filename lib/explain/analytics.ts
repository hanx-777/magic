import { getDb } from '@/lib/db';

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
}

export function listQuestions(limit = 200): QuestionRow[] {
  const rows = getDb()
    .prepare(
      `SELECT r.id, r.student_id AS studentId, s.student_no AS studentNo,
              s.display_name AS displayName, r.question, r.kp_id AS kpId,
              r.status, r.off_topic AS offTopic, r.created_at AS createdAt,
              EXISTS (SELECT 1 FROM explain_turns t
                       WHERE t.request_id = r.id AND t.kind = 'solution') AS revealed,
              (SELECT COUNT(*) FROM explain_turns t2 WHERE t2.request_id = r.id) AS turnCount
         FROM explain_requests r
         JOIN students s ON s.id = r.student_id
        ORDER BY r.created_at DESC
        LIMIT ?`,
    )
    .all(limit) as Array<Omit<QuestionRow, 'offTopic' | 'revealed'> & {
    offTopic: number;
    revealed: number;
  }>;
  return rows.map((r) => ({ ...r, offTopic: !!r.offTopic, revealed: !!r.revealed }));
}

/**
 * 班级困惑热词。用 SQLite 的 json_each 展开 topics 数组即可 —— 这个数据量
 * 下单独建一张 topic 索引表没有收益。
 */
export function listHotTopics(limit = 20): Array<{ topic: string; count: number }> {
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
  const total = (db.prepare('SELECT COUNT(*) AS n FROM explain_requests').get() as { n: number }).n;
  const revealed = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT request_id) AS n FROM explain_turns WHERE kind = 'solution'`,
      )
      .get() as { n: number }
  ).n;
  const recent7d = (
    db
      .prepare('SELECT COUNT(*) AS n FROM explain_requests WHERE created_at > ?')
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
    .all() as Array<{ studentNo: string; displayName: string; asked: number; revealed: number }>;
}
