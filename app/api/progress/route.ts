import { NextRequest } from "next/server";
import { createLogger } from "@/lib/logger";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { isStudentActive } from "@/lib/students/store";
import { getDb } from "@/lib/db";
import { KP_ID_PATTERN } from "@/lib/kp/schema";
import { getPublishedKnowledgePoint } from "@/lib/kp/store";
import { gradeChoiceQuestions } from "@/lib/quiz/grading";
import {
  recordConceptAttemptEvidence,
  recordLectureCompleted,
  recordHintViewed,
  recordLectureStarted,
} from "@/lib/knowledge-tracing/progress-events";
import {
  processCodeSubmission,
  SubmissionValidationError,
} from "@/lib/personalization/submission-pipeline";
import {
  getStudentKpState,
  recordConceptAttempt,
  recordLectureView,
  type ConceptAnswerInput,
} from "@/lib/progress/store";
import { getStoredCodeInsight } from "@/lib/personalization/submission-pipeline";

const log = createLogger("Progress");

interface ProgressBody {
  kind?: "concept" | "code" | "lecture" | "hint";
  kpId?: string;
  clientId?: string;
  sessionId?: string;
  completed?: boolean;
  level?: number;
  sourceId?: string;
  answers?: ConceptAnswerInput[];
  code?: string;
  verdict?: string;
  passedCases?: number;
  totalCases?: number;
  totalMs?: number;
  report?: unknown;
  hintLevel?: number;
}

/**
 * One endpoint for all three record kinds, discriminated by `kind`. They
 * share the same auth, the same "must be an active student" rule and the
 * same client-side retry buffer, so three near-identical routes would only
 * mean three places to keep in sync.
 *
 * Responses distinguish *retryable* from *terminal* outcomes, because the
 * client keeps anything unacknowledged queued forever: a 4xx tells it to
 * drop the record, a 5xx tells it to try again later.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");

  let body: ProgressBody;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_REQUEST", 400, "请求格式错误");
  }

  const { kind, kpId, clientId } = body;
  if (!kpId || !KP_ID_PATTERN.test(kpId)) {
    return apiError("INVALID_REQUEST", 400, "kpId 不合法");
  }

  if (session.role !== "student")
    return apiSuccess({ recorded: false, reason: "not-a-student" });

  // A disabled student still holds a valid cookie until it expires. Their
  // writes would fail on the students foreign key, and a 500 would make the
  // client retry the same doomed record every 15 seconds forever.
  if (!isStudentActive(session.sub)) {
    return apiError("INVALID_REQUEST", 403, "该学号已停用，请联系老师");
  }

  try {
    if (kind === "lecture") {
      if (body.completed) {
        recordLectureCompleted({
          studentId: session.sub,
          kpId,
          sessionId: body.sessionId ?? clientId ?? kpId,
          db: getDb(),
        });
      } else {
        recordLectureView(session.sub, kpId);
        recordLectureStarted({
          studentId: session.sub,
          kpId,
          sessionId: body.sessionId ?? clientId,
          db: getDb(),
        });
      }
      return apiSuccess({ recorded: true });
    }

    if (kind === "concept") {
      const answers = validateAnswers(body.answers);
      if (!answers)
        return apiError("INVALID_REQUEST", 400, "answers 格式不正确");

      // Only questions that belong to this knowledge point count. Without
      // this a client could set the score denominator to anything.
      const kp = await getPublishedKnowledgePoint(kpId);
      if (!kp) return apiError("INVALID_REQUEST", 404, "知识点不存在或未发布");
      const known = new Set(kp.conceptCheck.map((q) => q.id));
      const scoped = answers.filter((a) => known.has(a.questionId));
      if (scoped.length === 0)
        return apiError("INVALID_REQUEST", 400, "没有匹配该知识点的题目");

      const answerMap: Record<string, string[]> = Object.fromEntries(
        scoped.map((answer) => [answer.questionId, answer.selected]),
      );
      const graded = new Map(
        gradeChoiceQuestions(kp.conceptCheck, answerMap).map((result) => [
          result.questionId,
          result.correct === true,
        ]),
      );
      const serverGraded = scoped.map((answer) => ({
        ...answer,
        isCorrect: graded.get(answer.questionId) === true,
      }));
      const attempt = recordConceptAttempt(
        session.sub,
        kpId,
        serverGraded,
        clientId,
      );
      recordConceptAttemptEvidence({
        studentId: session.sub,
        kpId,
        attemptId: attempt.id,
        answers: serverGraded,
        db: getDb(),
      });
      return apiSuccess({
        recorded: true,
        attemptId: attempt.id,
        attemptNo: attempt.attemptNo,
      });
    }

    if (kind === "code") {
      if (typeof body.code !== "string" || typeof body.verdict !== "string") {
        return apiError("INVALID_REQUEST", 400, "code/verdict 缺失");
      }
      if (!["AC", "WA", "RE", "TLE"].includes(body.verdict)) {
        return apiError("INVALID_REQUEST", 400, "verdict 不合法");
      }
      const passedCases = toCount(body.passedCases);
      const totalCases = toCount(body.totalCases);
      if (totalCases === 0 || passedCases > totalCases) {
        return apiError("INVALID_REQUEST", 400, "判题用例数量不合法");
      }
      try {
        const processed = await processCodeSubmission({
          studentId: session.sub,
          kpId,
          code: body.code,
          verdict: body.verdict,
          passedCases,
          totalCases,
          totalMs: typeof body.totalMs === "number" ? body.totalMs : undefined,
          report: body.report,
          clientId,
          hintLevel: body.hintLevel,
        });
        return apiSuccess({
          recorded: true,
          submissionId: processed.submissionId,
          insight: processed.insight,
        });
      } catch (error) {
        if (error instanceof SubmissionValidationError)
          return apiError("INVALID_REQUEST", 400, error.message);
        throw error;
      }
    }

    if (kind === "hint") {
      const level = body.level;
      if (
        typeof level !== "number" ||
        !Number.isInteger(level) ||
        level < 1 ||
        level > 20
      ) {
        return apiError("INVALID_REQUEST", 400, "提示层级不合法");
      }
      if (!clientId) return apiError("INVALID_REQUEST", 400, "clientId 缺失");
      recordHintViewed({
        studentId: session.sub,
        kpId,
        level,
        sourceId: body.sourceId ?? clientId,
        db: getDb(),
      });
      return apiSuccess({ recorded: true });
    }

    return apiError("INVALID_REQUEST", 400, "未知的 kind");
  } catch (error) {
    log.error("Failed to record progress:", error);
    return apiError(
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Element-level validation: one malformed entry used to 500 and, worse, roll
 * back the student's whole submission. */
function validateAnswers(raw: unknown): ConceptAnswerInput[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: ConceptAnswerInput[] = [];
  for (const a of raw) {
    if (typeof a !== "object" || a === null) return null;
    const { questionId, selected, isCorrect } = a as Record<string, unknown>;
    if (typeof questionId !== "string" || !questionId) return null;
    if (!Array.isArray(selected) || selected.some((s) => typeof s !== "string"))
      return null;
    // A duplicated questionId would violate the answers primary key and take
    // the entire attempt down with it; keep the first and move on.
    if (seen.has(questionId)) continue;
    seen.add(questionId);
    out.push({
      questionId,
      selected: selected as string[],
      isCorrect: isCorrect === true,
    });
  }
  return out;
}

function toCount(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0
    ? Math.floor(v)
    : 0;
}

/** The caller's own prior state for one knowledge point, for page restore. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先登录");

  const kpId = req.nextUrl.searchParams.get("kpId");
  if (!kpId || !KP_ID_PATTERN.test(kpId))
    return apiError("INVALID_REQUEST", 400, "kpId 不合法");

  if (session.role !== "student") {
    return apiSuccess({ lastAttempt: null, lastCode: null });
  }
  return apiSuccess({
    ...getStudentKpState(session.sub, kpId),
    lastInsight: (() => {
      const submission = getDb()
        .prepare(
          `SELECT id FROM code_submissions
             WHERE student_id = ? AND kp_id = ?
             ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        )
        .get(session.sub, kpId) as { id: string } | undefined;
      return submission ? getStoredCodeInsight(submission.id, getDb()) : null;
    })(),
  });
}
