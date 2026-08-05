import { randomUUID } from "crypto";
import { getDb } from "@/lib/db";
import type {
  ExplainSessionStatus,
  LearningEventType,
  ProblemKind,
  PublicStudioStep,
  StudioPlan,
  StudioPlanPublic,
  StudioWorkspaceState,
} from "./studio-schema";
import { studioPlanSchema } from "./studio-schema";
import { recordExplainLearningEvidence } from "@/lib/knowledge-tracing/progress-events";

export type StudioArtifactKind = "intake" | "plan" | "review" | "solution";

export interface StudioSession {
  id: string;
  studentId: string;
  kpId: string | null;
  question: string;
  myAttempt: string | null;
  initialCode: string | null;
  attachmentId: string | null;
  mode: "studio";
  studioStatus: ExplainSessionStatus;
  problemKind: ProblemKind | null;
  independentPassedAt: number | null;
  localPassedAt: number | null;
  solutionRevealedAt: number | null;
  analysisGeneration: number;
  analysisStartedAt: number | null;
  workspaceState: StudioWorkspaceState | null;
  workspaceRevision: number;
  artifacts: Partial<Record<StudioArtifactKind, unknown>>;
  createdAt: number;
  updatedAt: number;
}

export interface PublicStudioSession extends Omit<
  StudioSession,
  "artifacts" | "independentPassedAt"
> {
  artifacts: Partial<Record<StudioArtifactKind, unknown>> & {
    plan?: StudioPlanPublic;
  };
}

export interface LearningEvent {
  id: string;
  requestId: string;
  studentId: string;
  type: LearningEventType;
  payload: unknown;
  clientId: string | null;
  createdAt: number;
}

interface SessionRow {
  id: string;
  student_id: string;
  kp_id: string | null;
  question: string;
  my_attempt: string | null;
  initial_code: string | null;
  attachment_id: string | null;
  mode: "legacy" | "studio";
  studio_status: ExplainSessionStatus | null;
  problem_kind: ProblemKind | null;
  independent_passed_at: number | null;
  local_passed_at: number | null;
  solution_revealed_at: number | null;
  analysis_generation: number;
  analysis_started_at: number | null;
  workspace_state: string | null;
  workspace_revision: number;
  created_at: number;
  updated_at: number;
}

interface EventRow {
  id: string;
  request_id: string;
  student_id: string;
  type: LearningEventType;
  payload: string;
  client_id: string | null;
  created_at: number;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function loadArtifacts(requestId: string): StudioSession["artifacts"] {
  const rows = getDb()
    .prepare("SELECT kind, payload FROM explain_artifacts WHERE request_id = ?")
    .all(requestId) as Array<{ kind: StudioArtifactKind; payload: string }>;
  return Object.fromEntries(
    rows.map((row) => [row.kind, parseJson(row.payload)]),
  );
}

function toSession(row: SessionRow): StudioSession {
  if (row.mode !== "studio" || !row.studio_status) {
    throw new Error("Explain request is not a studio session");
  }
  return {
    id: row.id,
    studentId: row.student_id,
    kpId: row.kp_id,
    question: row.question,
    myAttempt: row.my_attempt,
    initialCode: row.initial_code,
    attachmentId: row.attachment_id,
    mode: "studio",
    studioStatus: row.studio_status,
    problemKind: row.problem_kind,
    independentPassedAt: row.independent_passed_at,
    localPassedAt: row.local_passed_at,
    solutionRevealedAt: row.solution_revealed_at,
    analysisGeneration: row.analysis_generation,
    analysisStartedAt: row.analysis_started_at,
    workspaceState: row.workspace_state
      ? (parseJson(row.workspace_state) as StudioWorkspaceState | null)
      : null,
    workspaceRevision: row.workspace_revision,
    artifacts: loadArtifacts(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hintLevelsFromEvents(events: readonly LearningEvent[]): number[] {
  return [
    ...new Set(
      events
        .filter((event) => event.type === "hint_revealed")
        .map((event) => {
          const payload =
            event.payload &&
            typeof event.payload === "object" &&
            !Array.isArray(event.payload)
              ? (event.payload as Record<string, unknown>)
              : {};
          return payload.level;
        })
        .filter((level): level is number => {
          return (
            typeof level === "number" &&
            Number.isInteger(level) &&
            level >= 1 &&
            level <= 3
          );
        }),
    ),
  ].sort((a, b) => a - b);
}

function toPublicStep(step: StudioPlan["steps"][number]): PublicStudioStep {
  if (step.type !== "codeRunner") return step as PublicStudioStep;
  return {
    ...step,
    testCases: step.testCases
      .filter((testCase) => testCase.isHidden !== true)
      .map((testCase) => ({
        ...testCase,
        isHidden: false,
      })),
  } as PublicStudioStep;
}

export function toPublicStudioPlan(
  plan: StudioPlan,
  events: readonly LearningEvent[] = [],
): StudioPlanPublic {
  const { hints, steps, ...rest } = plan;
  return {
    ...rest,
    hintCount: hints.length,
    revealedHints: hintLevelsFromEvents(events)
      .map((level) => hints[level - 1])
      .filter((hint): hint is string => typeof hint === "string"),
    steps: steps.map(toPublicStep),
  };
}

export function toPublicStudioSession(
  session: StudioSession,
  events: readonly LearningEvent[] = listLearningEvents(session.id),
): PublicStudioSession {
  const {
    independentPassedAt: _independentPassedAt,
    artifacts,
    ...rest
  } = session;
  const { plan: _plan, solution: _solution, ...safeArtifacts } = artifacts;
  const publicArtifacts: PublicStudioSession["artifacts"] = {
    ...safeArtifacts,
  };
  const parsedPlan = studioPlanSchema.safeParse(artifacts.plan);
  if (parsedPlan.success) {
    publicArtifacts.plan = toPublicStudioPlan(parsedPlan.data, events);
  } else {
    delete publicArtifacts.plan;
  }
  return { ...rest, artifacts: publicArtifacts };
}

function toEvent(row: EventRow): LearningEvent {
  return {
    id: row.id,
    requestId: row.request_id,
    studentId: row.student_id,
    type: row.type,
    payload: parseJson(row.payload),
    clientId: row.client_id,
    createdAt: row.created_at,
  };
}

export function createStudioSession(input: {
  studentId: string;
  question: string;
  myAttempt?: string;
  initialCode?: string;
  kpId?: string;
  attachmentId?: string;
  clientId?: string;
}): StudioSession {
  const db = getDb();
  if (input.clientId) {
    const existing = db
      .prepare(
        `SELECT * FROM explain_requests
          WHERE client_id = ? AND student_id = ? AND mode = 'studio'`,
      )
      .get(input.clientId, input.studentId) as SessionRow | undefined;
    if (existing) {
      return toSession(existing);
    }
  }

  const now = Date.now();
  const id = randomUUID();
  const question = input.question.trim() || "（图片题目）";
  db.prepare(
    `INSERT INTO explain_requests
      (id, student_id, kp_id, question, my_attempt, status, client_id, created_at, updated_at,
       mode, studio_status, initial_code, attachment_id)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, 'studio', 'pending', ?, ?)`,
  ).run(
    id,
    input.studentId,
    input.kpId ?? null,
    question,
    input.myAttempt?.trim() || null,
    input.clientId ?? null,
    now,
    now,
    input.initialCode ?? null,
    input.attachmentId ?? null,
  );
  return getStudioSession(id)!;
}

export function getStudioSessionByClientId(
  clientId: string,
  studentId: string,
): StudioSession | null {
  const row = getDb()
    .prepare(
      "SELECT * FROM explain_requests WHERE client_id = ? AND student_id = ? AND mode = 'studio'",
    )
    .get(clientId, studentId) as SessionRow | undefined;
  return row ? toSession(row) : null;
}

export function getStudioSession(id: string): StudioSession | null {
  const row = getDb()
    .prepare("SELECT * FROM explain_requests WHERE id = ? AND mode = 'studio'")
    .get(id) as SessionRow | undefined;
  return row ? toSession(row) : null;
}

export function setStudioStatus(
  id: string,
  status: ExplainSessionStatus,
  problemKind?: ProblemKind,
): void {
  getDb()
    .prepare(
      `UPDATE explain_requests
          SET studio_status = ?, problem_kind = COALESCE(?, problem_kind),
              status = CASE WHEN ? = 'failed' THEN 'failed'
                            WHEN ? IN ('ready','completed') THEN 'answered'
                            ELSE status END,
              updated_at = ?
        WHERE id = ? AND mode = 'studio'`,
    )
    .run(status, problemKind ?? null, status, status, Date.now(), id);
}

export function beginStudioAnalysis(id: string): number {
  const db = getDb();
  return db.transaction(() => {
    const now = Date.now();
    const result = db
      .prepare(
        `UPDATE explain_requests
            SET analysis_generation = analysis_generation + 1,
                analysis_started_at = ?, studio_status = 'pending', updated_at = ?
          WHERE id = ? AND mode = 'studio'`,
      )
      .run(now, now, id);
    if (result.changes !== 1) throw new Error("Studio session not found");
    db.prepare("DELETE FROM explain_events WHERE request_id = ?").run(id);
    db.prepare(
      `UPDATE explain_requests
          SET workspace_state = NULL, independent_passed_at = NULL,
              local_passed_at = NULL, solution_revealed_at = NULL,
              workspace_revision = 0
        WHERE id = ?`,
    ).run(id);
    return (
      db
        .prepare(
          "SELECT analysis_generation FROM explain_requests WHERE id = ?",
        )
        .get(id) as { analysis_generation: number }
    ).analysis_generation;
  })();
}

export function markStudioAnalyzing(id: string, generation: number): boolean {
  return (
    getDb()
      .prepare(
        `UPDATE explain_requests
            SET studio_status = 'analyzing', analysis_started_at = ?, updated_at = ?
          WHERE id = ? AND mode = 'studio' AND analysis_generation = ?`,
      )
      .run(Date.now(), Date.now(), id, generation).changes === 1
  );
}

export function finishStudioAnalysis(
  id: string,
  generation: number,
  plan: StudioPlan,
): boolean {
  const db = getDb();
  return db.transaction(() => {
    const now = Date.now();
    const result = db
      .prepare(
        `UPDATE explain_requests
            SET studio_status = 'ready', status = 'answered', problem_kind = ?,
                topics = ?, related_kp_ids = ?, off_topic = ?, updated_at = ?
          WHERE id = ? AND mode = 'studio' AND analysis_generation = ?`,
      )
      .run(
        plan.problemKind,
        JSON.stringify(plan.concepts),
        JSON.stringify(plan.relatedKpIds),
        plan.offTopic ? 1 : 0,
        now,
        id,
        generation,
      );
    if (result.changes !== 1) return false;
    db.prepare(
      `INSERT INTO explain_artifacts (request_id, kind, payload, created_at, updated_at)
       VALUES (?, 'plan', ?, ?, ?)
       ON CONFLICT(request_id, kind) DO UPDATE
         SET payload = excluded.payload, updated_at = excluded.updated_at`,
    ).run(id, JSON.stringify(plan), now, now);
    return true;
  })();
}

export function failStudioAnalysis(id: string, generation: number): boolean {
  const now = Date.now();
  return (
    getDb()
      .prepare(
        `UPDATE explain_requests
            SET studio_status = 'failed', status = 'failed', updated_at = ?
          WHERE id = ? AND mode = 'studio' AND analysis_generation = ?`,
      )
      .run(now, id, generation).changes === 1
  );
}

export function saveStudioArtifact(
  id: string,
  kind: StudioArtifactKind,
  payload: unknown,
): void {
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO explain_artifacts (request_id, kind, payload, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(request_id, kind) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    )
    .run(id, kind, JSON.stringify(payload), now, now);
}

export function saveStudioArtifactIfCurrent(
  id: string,
  generation: number,
  kind: StudioArtifactKind,
  payload: unknown,
): boolean {
  const db = getDb();
  return db.transaction(() => {
    const current = db
      .prepare(
        "SELECT analysis_generation FROM explain_requests WHERE id = ? AND mode = 'studio'",
      )
      .get(id) as { analysis_generation: number } | undefined;
    if (!current || current.analysis_generation !== generation) return false;
    const now = Date.now();
    db.prepare(
      `INSERT INTO explain_artifacts (request_id, kind, payload, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(request_id, kind) DO UPDATE
         SET payload = excluded.payload, updated_at = excluded.updated_at`,
    ).run(id, kind, JSON.stringify(payload), now, now);
    return true;
  })();
}

export function saveStudioWorkspaceState(
  id: string,
  studentId: string,
  state: StudioWorkspaceState,
  version: { analysisGeneration: number; workspaceRevision: number },
): number | null {
  const db = getDb();
  return db.transaction(() => {
    const result = db
      .prepare(
        `UPDATE explain_requests
            SET workspace_state = ?, initial_code = ?, workspace_revision = workspace_revision + 1,
                updated_at = ?
          WHERE id = ? AND student_id = ? AND mode = 'studio'
            AND analysis_generation = ? AND workspace_revision = ?`,
      )
      .run(
        JSON.stringify(state),
        state.code,
        Date.now(),
        id,
        studentId,
        version.analysisGeneration,
        version.workspaceRevision,
      );
    if (result.changes !== 1) return null;
    return (
      db
        .prepare("SELECT workspace_revision FROM explain_requests WHERE id = ?")
        .get(id) as { workspace_revision: number }
    ).workspace_revision;
  })();
}

export function appendStudioSupplement(id: string, supplement: string): void {
  const session = getStudioSession(id);
  if (!session) throw new Error("Studio session not found");
  const current =
    session.artifacts.intake &&
    typeof session.artifacts.intake === "object" &&
    !Array.isArray(session.artifacts.intake)
      ? (session.artifacts.intake as Record<string, unknown>)
      : {};
  const supplements = Array.isArray(current.supplements)
    ? current.supplements.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  saveStudioArtifact(id, "intake", {
    ...current,
    errorCode: undefined,
    message: undefined,
    supplements: [...supplements, supplement],
  });
  setStudioStatus(id, "pending");
}

export function recordLearningEvent(input: {
  requestId: string;
  studentId: string;
  type: LearningEventType;
  payload: unknown;
  clientId?: string;
}): LearningEvent {
  const db = getDb();
  const session = getStudioSession(input.requestId);
  if (!session || session.studentId !== input.studentId)
    throw new Error("Studio session not found");

  if (input.clientId) {
    const existing = db
      .prepare(
        "SELECT * FROM explain_events WHERE request_id = ? AND client_id = ?",
      )
      .get(input.requestId, input.clientId) as EventRow | undefined;
    if (existing) return toEvent(existing);
  }

  const row: EventRow = {
    id: randomUUID(),
    request_id: input.requestId,
    student_id: input.studentId,
    type: input.type,
    payload: JSON.stringify(input.payload ?? {}),
    client_id: input.clientId ?? null,
    created_at: Date.now(),
  };
  const eventPayload =
    input.payload &&
    typeof input.payload === "object" &&
    !Array.isArray(input.payload)
      ? (input.payload as Record<string, unknown>)
      : {};
  const submittedCode =
    input.type === "code_run" && typeof eventPayload.code === "string"
      ? eventPayload.code
      : null;
  if (submittedCode && submittedCode.length > 50000)
    throw new Error("Submitted code is too long");
  const allPublicTestsPassed =
    input.type === "code_run" &&
    eventPayload.allPublicTestsPassed === true &&
    eventPayload.verdict === "AC";
  const reviewCompleted =
    input.type === "checkpoint_completed" &&
    (() => {
      const stepId = eventPayload.stepId;
      if (typeof stepId !== "string") return false;
      const parsedPlan = studioPlanSchema.safeParse(session.artifacts.plan);
      return (
        parsedPlan.success &&
        parsedPlan.data.steps.some(
          (step) => step.id === stepId && step.type === "review",
        )
      );
    })();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO explain_events (id, request_id, student_id, type, payload, client_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id,
      row.request_id,
      row.student_id,
      row.type,
      row.payload,
      row.client_id,
      row.created_at,
    );

    if (submittedCode !== null) {
      db.prepare(
        "UPDATE explain_requests SET initial_code = ?, updated_at = ? WHERE id = ?",
      ).run(submittedCode, row.created_at, input.requestId);
    }

    if (input.type !== "validation_passed") {
      const explainEventTypes = new Set([
        "checkpoint_completed",
        "code_run",
        "trace_completed",
        "hint_revealed",
        "solution_revealed",
      ]);
      if (explainEventTypes.has(input.type)) {
        const stepId = eventPayload.stepId;
        const parsedPlan = studioPlanSchema.safeParse(session.artifacts.plan);
        const step =
          parsedPlan.success && typeof stepId === "string"
            ? parsedPlan.data.steps.find((item) => item.id === stepId)
            : undefined;
        recordExplainLearningEvidence({
          studentId: input.studentId,
          requestId: input.requestId,
          kpId: session.kpId,
          eventId: row.id,
          eventType: input.type,
          payload: eventPayload,
          stepType: step?.type,
          occurredAt: row.created_at,
          db,
        });
      }
    }

    if (allPublicTestsPassed) {
      db.prepare(
        `UPDATE explain_requests
            SET local_passed_at = CASE
                  WHEN solution_revealed_at IS NULL THEN COALESCE(local_passed_at, ?)
                  ELSE local_passed_at END,
                updated_at = ?
          WHERE id = ?`,
      ).run(row.created_at, row.created_at, input.requestId);
    }

    if (reviewCompleted) {
      db.prepare(
        `UPDATE explain_requests
            SET studio_status = 'completed', updated_at = ?
          WHERE id = ?`,
      ).run(row.created_at, input.requestId);
    }

    if (input.type === "validation_passed") {
      db.prepare(
        `UPDATE explain_requests
            SET independent_passed_at = CASE
                  WHEN solution_revealed_at IS NULL THEN COALESCE(independent_passed_at, ?)
                  ELSE independent_passed_at END,
                studio_status = 'completed', updated_at = ?
          WHERE id = ?`,
      ).run(row.created_at, row.created_at, input.requestId);
    }
  })();

  return toEvent(row);
}

export function listLearningEvents(requestId: string): LearningEvent[] {
  return (
    getDb()
      .prepare(
        "SELECT * FROM explain_events WHERE request_id = ? ORDER BY created_at, id",
      )
      .all(requestId) as EventRow[]
  ).map(toEvent);
}

export function canRevealStudioSolution(
  requestId: string,
  studentId: string,
): boolean {
  const session = getStudioSession(requestId);
  if (!session || session.studentId !== studentId) return false;
  const parsedPlan = studioPlanSchema.safeParse(session.artifacts.plan);
  if (!parsedPlan.success) return false;

  const eligibleSteps = new Map<string, LearningEventType>();
  for (const step of parsedPlan.data.steps) {
    if (step.type === "codeRunner") {
      eligibleSteps.set(step.id, "code_run");
    } else if (step.type === "checkpoint") {
      eligibleSteps.set(step.id, "checkpoint_completed");
    }
  }

  return listLearningEvents(requestId).some((event) => {
    if (!event.payload || typeof event.payload !== "object") return false;
    const stepId = (event.payload as Record<string, unknown>).stepId;
    return (
      typeof stepId === "string" && eligibleSteps.get(stepId) === event.type
    );
  });
}

export function markStudioSolutionRevealed(
  requestId: string,
  studentId: string,
): void {
  const session = getStudioSession(requestId);
  if (!session || session.studentId !== studentId)
    throw new Error("Studio session not found");
  const now = Date.now();
  getDb().transaction(() => {
    getDb()
      .prepare(
        `UPDATE explain_requests
            SET solution_revealed_at = COALESCE(solution_revealed_at, ?), updated_at = ?
          WHERE id = ?`,
      )
      .run(now, now, requestId);
    recordLearningEvent({
      requestId,
      studentId,
      type: "solution_revealed",
      payload: {},
      clientId: `solution:${requestId}`,
    });
  })();
}
