import { randomUUID } from 'crypto';
import { getDb } from '@/lib/db';
import { cleanTopic, normalizeTopic } from './normalize';
import type { TopicRequest, TopicRequestStatus } from './types';

export type { TopicRequest, TopicRequestStatus } from './types';
export { GENERATING_STALE_MS, isStaleGenerating } from './types';

/**
 * 知识点点播队列。
 *
 * 一个「话题」一行，不是「一次提交」一行 —— 教师需要看到的是需求的大小，
 * 而不是同一个诉求被不同人用不同写法提交了七遍。去重分四层：归一化键
 * （本文件）、一人一票的复合主键（表级事实）、提交时的输入联想（真正拦住
 * 重复的地方）、以及教师手动合并（兜住前三层抓不到的语义重复）。
 */

interface Row {
  id: string;
  topic_key: string;
  topic: string;
  status: TopicRequestStatus;
  kp_id: string | null;
  merged_into: string | null;
  decline_note: string | null;
  vote_count?: number;
  created_at: number;
  updated_at: number;
}

const toRequest = (r: Row): TopicRequest => ({
  id: r.id,
  topicKey: r.topic_key,
  topic: r.topic,
  status: r.status,
  kpId: r.kp_id,
  mergedInto: r.merged_into,
  declineNote: r.decline_note,
  voteCount: r.vote_count ?? 0,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const WITH_VOTES = `
  SELECT r.*, (SELECT COUNT(*) FROM topic_request_votes v WHERE v.request_id = r.id) AS vote_count
    FROM topic_requests r`;

/** Thrown when a teacher acts on a row someone else already moved. Maps to 409. */
export class TopicRequestConflictError extends Error {
  constructor(public readonly id: string) {
    super(`Topic request "${id}" was already handled`);
    this.name = 'TopicRequestConflictError';
  }
}

/**
 * Records one student's wish for a topic.
 *
 * Idempotent by construction: the topic collapses onto an existing row via
 * `topic_key`, and the vote is a composite primary key, so a double-tapped
 * button cannot inflate demand. No clientId needed.
 */
export function submitTopicRequest(
  studentId: string,
  rawTopic: string,
  note?: string,
): TopicRequest {
  const db = getDb();
  const topic = cleanTopic(rawTopic);
  const topicKey = normalizeTopic(topic);
  const now = Date.now();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO topic_requests (id, topic_key, topic, status, created_at, updated_at)
       VALUES (?, ?, ?, 'open', ?, ?)
       ON CONFLICT(topic_key) DO NOTHING`,
    ).run(randomUUID(), topicKey, topic, now, now);

    const row = db.prepare('SELECT id FROM topic_requests WHERE topic_key = ?').get(topicKey) as {
      id: string;
    };

    db.prepare(
      `INSERT INTO topic_request_votes (request_id, student_id, note, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(request_id, student_id) DO NOTHING`,
    ).run(row.id, studentId, note ?? null, now);
  })();

  return getByTopicKey(topicKey)!;
}

export function getByTopicKey(topicKey: string): TopicRequest | null {
  const row = getDb().prepare(`${WITH_VOTES} WHERE r.topic_key = ?`).get(topicKey) as
    | Row
    | undefined;
  return row ? toRequest(row) : null;
}

export function getTopicRequest(id: string): TopicRequest | null {
  const row = getDb().prepare(`${WITH_VOTES} WHERE r.id = ?`).get(id) as Row | undefined;
  return row ? toRequest(row) : null;
}

/** Teacher queue: everything except merged rows, most-wanted first. */
export function listTopicRequests(): TopicRequest[] {
  const rows = getDb()
    .prepare(
      `${WITH_VOTES} WHERE r.status != 'merged'
        ORDER BY (r.status = 'open') DESC, vote_count DESC, r.updated_at DESC`,
    )
    .all() as Row[];
  return rows.map(toRequest);
}

/** Open topics a student can add their vote to. */
export function listOpenTopics(limit = 10): TopicRequest[] {
  const rows = getDb()
    .prepare(
      `${WITH_VOTES} WHERE r.status IN ('open','planned')
        ORDER BY vote_count DESC, r.created_at DESC LIMIT ?`,
    )
    .all(limit) as Row[];
  return rows.map(toRequest);
}

/** What this student asked for, so they can see it was heard. */
export function listStudentTopicRequests(studentId: string): TopicRequest[] {
  const rows = getDb()
    .prepare(
      `${WITH_VOTES}
        JOIN topic_request_votes v ON v.request_id = r.id AND v.student_id = ?
       ORDER BY r.updated_at DESC`,
    )
    .all(studentId) as Row[];
  return rows.map(toRequest);
}

export function hasVoted(requestId: string, studentId: string): boolean {
  return (
    getDb()
      .prepare('SELECT 1 FROM topic_request_votes WHERE request_id = ? AND student_id = ?')
      .get(requestId, studentId) !== undefined
  );
}

/** How many topics this student currently has waiting — queue hygiene, not a quota. */
export function countOpenVotes(studentId: string): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM topic_request_votes v
         JOIN topic_requests r ON r.id = v.request_id
        WHERE v.student_id = ? AND r.status IN ('open','planned')`,
    )
    .get(studentId) as { n: number };
  return row.n;
}

export function withdrawVote(requestId: string, studentId: string): void {
  getDb()
    .prepare('DELETE FROM topic_request_votes WHERE request_id = ? AND student_id = ?')
    .run(requestId, studentId);
}

/** Type-ahead: existing open topics whose text contains the query. */
export function suggestTopics(query: string, limit = 5): TopicRequest[] {
  const key = normalizeTopic(query);
  if (!key) return [];
  const rows = getDb()
    .prepare(
      `${WITH_VOTES} WHERE r.status IN ('open','planned','published')
         AND r.topic_key LIKE '%' || ? || '%'
       ORDER BY vote_count DESC LIMIT ?`,
    )
    .all(key, limit) as Row[];
  return rows.map(toRequest);
}

/**
 * Moves a request to a new state under an optimistic lock.
 *
 * `from` is the set of states the caller believed it was in. Two teachers
 * clicking 生成并发布 on the same row must not both start a 5-minute
 * generation — the second gets a conflict, not a silent duplicate. Same
 * discipline as lib/kp/store.ts: the constraint is the authority, not a
 * preceding read.
 */
export function transitionTopicRequest(
  id: string,
  to: TopicRequestStatus,
  from: TopicRequestStatus[],
  fields: { kpId?: string; declineNote?: string } = {},
): TopicRequest {
  const db = getDb();
  const placeholders = from.map(() => '?').join(',');
  const result = db
    .prepare(
      `UPDATE topic_requests
          SET status = ?, updated_at = ?,
              kp_id = COALESCE(?, kp_id),
              decline_note = COALESCE(?, decline_note)
        WHERE id = ? AND status IN (${placeholders})`,
    )
    .run(to, Date.now(), fields.kpId ?? null, fields.declineNote ?? null, id, ...from);

  if (result.changes === 0) throw new TopicRequestConflictError(id);
  return getTopicRequest(id)!;
}

/**
 * Folds `sourceId`'s votes into `targetId`. This is what catches the semantic
 * near-duplicates normalization cannot.
 *
 * `OR IGNORE` handles a student who voted for both rows — without it the
 * composite primary key would abort the whole merge.
 */
export function mergeTopicRequest(sourceId: string, targetId: string): void {
  if (sourceId === targetId) throw new Error('Cannot merge a topic request into itself');
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      'UPDATE OR IGNORE topic_request_votes SET request_id = ? WHERE request_id = ?',
    ).run(targetId, sourceId);
    db.prepare('DELETE FROM topic_request_votes WHERE request_id = ?').run(sourceId);
    db.prepare(
      `UPDATE topic_requests SET status = 'merged', merged_into = ?, updated_at = ? WHERE id = ?`,
    ).run(targetId, Date.now(), sourceId);
  })();
}

export function countOpenRequests(): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM topic_requests WHERE status IN ('open','planned')`)
    .get() as { n: number };
  return row.n;
}
