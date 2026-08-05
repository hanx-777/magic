import { randomUUID } from "crypto";
import { getDb } from "@/lib/db";

/**
 * 习题讲解：学生自带题目的提问与模型的每一轮回答。
 *
 * 与 lib/code-judge/diagnose.ts 刻意相反 —— 那里模型失败就静默降级为 null
 * 是对的（判题结论已经渲染在屏幕上了），这里**提问本身就是产物**：请求行在
 * 调用模型之前写入，模型失败也留下「有学生问过这个」。对教师来说，班级在问
 * 什么是这个产品里信息量最高的信号，它与模型答没答出来无关。
 */

export type TurnKind = "explain" | "solution" | "followup";
export type ExplainStatus = "pending" | "answered" | "failed";

/** 4 turns = the first explanation, one solution reveal, and two follow-ups. */
export const MAX_TURNS = 4;

export interface ExplainRequest {
  id: string;
  studentId: string;
  kpId: string | null;
  question: string;
  myAttempt: string | null;
  subject: string | null;
  status: ExplainStatus;
  topics: string[];
  relatedKpIds: string[];
  offTopic: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ExplainTurn {
  id: string;
  requestId: string;
  turnNo: number;
  kind: TurnKind;
  ask: string | null;
  payload: unknown;
  evidenceBundleId: string | null;
  createdAt: number;
}

interface RequestRow {
  id: string;
  student_id: string;
  kp_id: string | null;
  question: string;
  my_attempt: string | null;
  subject: string | null;
  status: ExplainStatus;
  topics: string | null;
  related_kp_ids: string | null;
  off_topic: number;
  created_at: number;
  updated_at: number;
}

interface TurnRow {
  id: string;
  request_id: string;
  turn_no: number;
  kind: TurnKind;
  ask: string | null;
  payload: string;
  evidence_bundle_id: string | null;
  created_at: number;
}

export type ExplainTurnClaimResult =
  | { status: "claimed"; claimId: string }
  | { status: "existing"; turn: ExplainTurn }
  | { status: "in_progress" }
  | { status: "limit" };

const TURN_CLAIM_STALE_MS = 10 * 60 * 1000;

function parseJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

const toRequest = (r: RequestRow): ExplainRequest => ({
  id: r.id,
  studentId: r.student_id,
  kpId: r.kp_id,
  question: r.question,
  myAttempt: r.my_attempt,
  subject: r.subject,
  status: r.status,
  topics: parseJsonArray(r.topics),
  relatedKpIds: parseJsonArray(r.related_kp_ids),
  offTopic: !!r.off_topic,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toTurn = (r: TurnRow): ExplainTurn => ({
  id: r.id,
  requestId: r.request_id,
  turnNo: r.turn_no,
  kind: r.kind,
  ask: r.ask,
  // Stored verbatim as the model returned it; shape varies by `kind`.
  payload: (() => {
    try {
      return JSON.parse(r.payload);
    } catch {
      return null;
    }
  })(),
  evidenceBundleId: r.evidence_bundle_id,
  createdAt: r.created_at,
});

/** Written BEFORE the model is called — see the module comment. */
export function createExplainRequest(input: {
  studentId: string;
  question: string;
  myAttempt?: string;
  subject?: string;
  kpId?: string;
  clientId?: string;
}): ExplainRequest {
  const db = getDb();
  const now = Date.now();
  const id = randomUUID();

  if (input.clientId) {
    const existing = db
      .prepare(
        "SELECT * FROM explain_requests WHERE student_id = ? AND client_id = ?",
      )
      .get(input.studentId, input.clientId) as RequestRow | undefined;
    if (existing) return toRequest(existing);
  }

  db.prepare(
    `INSERT INTO explain_requests
       (id, student_id, kp_id, question, my_attempt, subject, status, client_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(
    id,
    input.studentId,
    input.kpId ?? null,
    input.question,
    input.myAttempt ?? null,
    input.subject ?? null,
    input.clientId ?? null,
    now,
    now,
  );

  return getExplainRequest(id)!;
}

export function markAnswered(
  id: string,
  meta: { topics?: string[]; relatedKpIds?: string[]; offTopic?: boolean },
): void {
  getDb()
    .prepare(
      `UPDATE explain_requests
          SET status = 'answered', topics = ?, related_kp_ids = ?, off_topic = ?, updated_at = ?
        WHERE id = ?`,
    )
    .run(
      meta.topics ? JSON.stringify(meta.topics) : null,
      meta.relatedKpIds ? JSON.stringify(meta.relatedKpIds) : null,
      meta.offTopic ? 1 : 0,
      Date.now(),
      id,
    );
}

export function markFailed(id: string): void {
  getDb()
    .prepare(
      `UPDATE explain_requests SET status = 'failed', updated_at = ? WHERE id = ?`,
    )
    .run(Date.now(), id);
}

export function addTurn(input: {
  requestId: string;
  kind: TurnKind;
  payload: unknown;
  ask?: string;
  model?: string;
  evidenceBundleId?: string;
}): ExplainTurn {
  const db = getDb();
  const id = randomUUID();
  const now = Date.now();

  db.transaction(() => {
    const row = db
      .prepare(
        "SELECT COALESCE(MAX(turn_no), 0) AS n FROM explain_turns WHERE request_id = ?",
      )
      .get(input.requestId) as { n: number };

    db.prepare(
      `INSERT INTO explain_turns
         (id, request_id, turn_no, kind, ask, payload, model, created_at, evidence_bundle_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.requestId,
      row.n + 1,
      input.kind,
      input.ask ?? null,
      JSON.stringify(input.payload),
      input.model ?? null,
      now,
      input.evidenceBundleId ?? null,
    );
  })();

  const row = getDb()
    .prepare("SELECT * FROM explain_turns WHERE id = ?")
    .get(id) as TurnRow;
  return toTurn(row);
}

/** Reserve one follow-on slot before the model call begins. */
export function claimExplainTurn(input: {
  requestId: string;
  kind: "solution" | "followup";
  clientId: string;
  maxTurns: number;
}): ExplainTurnClaimResult {
  const db = getDb();
  return db.transaction((): ExplainTurnClaimResult => {
    const now = Date.now();
    db.prepare("DELETE FROM explain_turn_claims WHERE created_at < ?").run(
      now - TURN_CLAIM_STALE_MS,
    );

    const existing = db
      .prepare(
        input.kind === "solution"
          ? `SELECT * FROM explain_turns
               WHERE request_id = ? AND (client_id = ? OR kind = 'solution')
               ORDER BY CASE WHEN client_id = ? THEN 0 ELSE 1 END LIMIT 1`
          : "SELECT * FROM explain_turns WHERE request_id = ? AND client_id = ? LIMIT 1",
      )
      .get(
        ...(input.kind === "solution"
          ? [input.requestId, input.clientId, input.clientId]
          : [input.requestId, input.clientId]),
      ) as TurnRow | undefined;
    if (existing) return { status: "existing", turn: toTurn(existing) };

    const active = db
      .prepare(
        input.kind === "solution"
          ? `SELECT 1 FROM explain_turn_claims
               WHERE request_id = ? AND (client_id = ? OR kind = 'solution') LIMIT 1`
          : `SELECT 1 FROM explain_turn_claims
               WHERE request_id = ? AND client_id = ? LIMIT 1`,
      )
      .get(input.requestId, input.clientId);
    if (active) return { status: "in_progress" };

    const usage = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM explain_turns WHERE request_id = ?) +
           (SELECT COUNT(*) FROM explain_turn_claims WHERE request_id = ?) AS n`,
      )
      .get(input.requestId, input.requestId) as { n: number };
    if (usage.n >= input.maxTurns) return { status: "limit" };

    const claimId = randomUUID();
    db.prepare(
      `INSERT INTO explain_turn_claims (id, request_id, kind, client_id, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(claimId, input.requestId, input.kind, input.clientId, now);
    return { status: "claimed", claimId };
  })();
}

/** Atomically convert a reserved model call into its persisted turn. */
export function completeExplainTurn(input: {
  claimId: string;
  requestId: string;
  kind: "solution" | "followup";
  clientId: string;
  payload: unknown;
  ask?: string;
  model?: string;
  evidenceBundleId?: string;
}): ExplainTurn {
  const db = getDb();
  return db.transaction(() => {
    const claim = db
      .prepare(
        `SELECT 1 FROM explain_turn_claims
          WHERE id = ? AND request_id = ? AND kind = ? AND client_id = ?`,
      )
      .get(input.claimId, input.requestId, input.kind, input.clientId);
    if (!claim) throw new Error("Explain turn claim expired");

    const row = db
      .prepare(
        "SELECT COALESCE(MAX(turn_no), 0) AS n FROM explain_turns WHERE request_id = ?",
      )
      .get(input.requestId) as { n: number };
    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO explain_turns
         (id, request_id, turn_no, kind, ask, payload, model, created_at, client_id, evidence_bundle_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.requestId,
      row.n + 1,
      input.kind,
      input.ask ?? null,
      JSON.stringify(input.payload),
      input.model ?? null,
      now,
      input.clientId,
      input.evidenceBundleId ?? null,
    );
    db.prepare("DELETE FROM explain_turn_claims WHERE id = ?").run(
      input.claimId,
    );
    return toTurn(
      db.prepare("SELECT * FROM explain_turns WHERE id = ?").get(id) as TurnRow,
    );
  })();
}

export function releaseExplainTurnClaim(claimId: string): void {
  getDb().prepare("DELETE FROM explain_turn_claims WHERE id = ?").run(claimId);
}

export function getExplainRequest(id: string): ExplainRequest | null {
  const row = getDb()
    .prepare("SELECT * FROM explain_requests WHERE id = ?")
    .get(id) as RequestRow | undefined;
  return row ? toRequest(row) : null;
}

export function listTurns(requestId: string): ExplainTurn[] {
  const rows = getDb()
    .prepare(
      "SELECT * FROM explain_turns WHERE request_id = ? ORDER BY turn_no",
    )
    .all(requestId) as TurnRow[];
  return rows.map(toTurn);
}

export function countTurns(requestId: string): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM explain_turns WHERE request_id = ?")
    .get(requestId) as { n: number };
  return row.n;
}

export function hasSolutionTurn(requestId: string): boolean {
  return (
    getDb()
      .prepare(
        `SELECT 1 FROM explain_turns WHERE request_id = ? AND kind = 'solution'`,
      )
      .get(requestId) !== undefined
  );
}

/** A student's own questions, newest first. */
export function listStudentRequests(
  studentId: string,
  limit = 30,
): ExplainRequest[] {
  const rows = getDb()
    .prepare(
      "SELECT * FROM explain_requests WHERE student_id = ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(studentId, limit) as RequestRow[];
  return rows.map(toRequest);
}
