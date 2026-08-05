import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";
import { getConceptPrerequisites } from "@/lib/knowledge/store";
import {
  getPublishedKnowledgePoint,
  listPublishedKnowledgePoints,
} from "@/lib/kp/store";
import type { KnowledgePoint } from "@/lib/kp/types";
import {
  createEvidenceBundle,
  getEvidenceBundle,
  retrieveKnowledge,
} from "@/lib/knowledge-base/store";
import { recordUnmappedRecord } from "@/lib/knowledge-tracing/store";
import {
  attachCodeSubmissionEvidenceBundle,
  recordCodeSubmission,
  type CodeSubmissionRecord,
} from "@/lib/progress/store";
import { recordCodeSubmissionEvidence } from "@/lib/knowledge-tracing/progress-events";
import { chooseAttributionProposal } from "./attribution";
import { extractExecutionFacts } from "./execution-facts";
import {
  createErrorAttribution,
  createNextLearningActionSet,
  getActionSetForSubmission,
  getLatestAttributionForSubmission,
  listCompletedActivities,
  toPublicErrorAttribution,
} from "./store";
import { buildNextLearningActions } from "./recommendations";
import type {
  ExecutionCaseFactInput,
  ExecutionSnapshot,
  PublicCodeInsight,
  RecommendationActivity,
} from "./types";

export class SubmissionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionValidationError";
  }
}

interface RawCase {
  caseId?: unknown;
  verdict?: unknown;
  actualOutput?: unknown;
  errorMessage?: unknown;
  errorType?: unknown;
}

export interface NormalizedSubmissionReport {
  snapshot: ExecutionSnapshot;
  storedReport: Record<string, unknown> | null;
  passedCases: number;
  totalCases: number;
}

const VERDICT_RANK: Record<ExecutionSnapshot["verdict"], number> = {
  AC: 0,
  WA: 1,
  RE: 2,
  TLE: 3,
};

function aggregateVerdict(
  cases: ExecutionCaseFactInput[],
): ExecutionSnapshot["verdict"] {
  return cases.reduce<ExecutionSnapshot["verdict"]>(
    (worst, item) =>
      VERDICT_RANK[item.verdict] > VERDICT_RANK[worst] ? item.verdict : worst,
    "AC",
  );
}

function validVerdict(
  value: unknown,
): value is ExecutionCaseFactInput["verdict"] {
  return value === "AC" || value === "WA" || value === "RE" || value === "TLE";
}

export function normalizeClientExecutionReport(
  kp: KnowledgePoint,
  rawReport: unknown,
  requestedVerdict: string,
  requestedPassedCases: number,
  requestedTotalCases: number,
): NormalizedSubmissionReport {
  if (!rawReport) {
    return {
      snapshot: {
        verdict: requestedVerdict as ExecutionSnapshot["verdict"],
        cases: [],
      },
      storedReport: null,
      passedCases: requestedPassedCases,
      totalCases: requestedTotalCases,
    };
  }
  if (
    typeof rawReport !== "object" ||
    rawReport === null ||
    Array.isArray(rawReport)
  )
    throw new SubmissionValidationError("判题报告格式不正确");
  const rawCases = (rawReport as { cases?: unknown }).cases;
  if (
    !Array.isArray(rawCases) ||
    rawCases.length !== kp.exercise.testCases.length
  )
    throw new SubmissionValidationError("判题报告用例数量与当前练习不一致");

  const testCases = new Map(
    kp.exercise.testCases.map((testCase) => [testCase.id, testCase]),
  );
  const seen = new Set<string>();
  const cases: ExecutionCaseFactInput[] = [];
  const storedCases: Array<Record<string, unknown>> = [];
  for (const rawCase of rawCases as RawCase[]) {
    if (typeof rawCase.caseId !== "string" || seen.has(rawCase.caseId))
      throw new SubmissionValidationError("判题报告包含重复或无效用例");
    const testCase = testCases.get(rawCase.caseId);
    if (!testCase || !validVerdict(rawCase.verdict))
      throw new SubmissionValidationError("判题报告包含未知用例或判题状态");
    seen.add(rawCase.caseId);
    const isHidden = testCase.isHidden === true;
    const item: ExecutionCaseFactInput = {
      caseId: testCase.id,
      description: isHidden ? undefined : testCase.description,
      input: isHidden ? undefined : testCase.input,
      verdict: rawCase.verdict,
      expectedOutput: isHidden ? "" : testCase.expected,
      ...(isHidden || typeof rawCase.actualOutput !== "string"
        ? {}
        : { actualOutput: rawCase.actualOutput }),
      ...(isHidden || typeof rawCase.errorType !== "string"
        ? {}
        : { errorType: rawCase.errorType }),
      ...(isHidden || typeof rawCase.errorMessage !== "string"
        ? {}
        : { errorMessage: rawCase.errorMessage }),
    };
    cases.push(item);
    storedCases.push({
      caseId: item.caseId,
      verdict: item.verdict,
      isHidden,
      ...(item.actualOutput !== undefined
        ? { actualOutput: item.actualOutput }
        : {}),
      ...(item.errorType ? { errorType: item.errorType } : {}),
      ...(item.errorMessage ? { errorMessage: item.errorMessage } : {}),
    });
  }
  if (seen.size !== testCases.size)
    throw new SubmissionValidationError("判题报告缺少用例");
  const verdict = aggregateVerdict(cases);
  const passedCases = cases.filter((item) => item.verdict === "AC").length;
  if (
    requestedVerdict !== verdict ||
    requestedPassedCases !== passedCases ||
    requestedTotalCases !== cases.length
  )
    throw new SubmissionValidationError("判题报告汇总结果与提交结果不一致");
  return {
    snapshot: { verdict, cases },
    storedReport: { verdict, cases: storedCases },
    passedCases,
    totalCases: cases.length,
  };
}

function activityCatalog(points: KnowledgePoint[]): RecommendationActivity[] {
  return points
    .filter((kp) => kp.status === "published")
    .map((kp) => {
      const conceptIds = [
        ...(kp.conceptIds ?? []),
        ...kp.conceptCheck.flatMap((question) =>
          (question.assessmentTags ?? []).map((tag) => tag.conceptId),
        ),
        ...(kp.exercise.assessmentTags ?? []).map((tag) => tag.conceptId),
      ];
      return {
        kpId: kp.id,
        title: kp.title,
        conceptIds: [...new Set(conceptIds)],
        difficulty: kp.difficulty,
        hasLecture:
          kp.studentLecture.scenes.length > 0 || kp.explanation.length > 0,
        hasConceptCheck: kp.conceptCheck.some(
          (question) => (question.assessmentTags ?? []).length > 0,
        ),
        hasExercise:
          (kp.exercise.assessmentTags ?? []).length > 0 &&
          kp.exercise.testCases.length > 0,
      };
    });
}

function errorMappings(db: Database.Database): Record<string, string[]> {
  const rows = db
    .prepare(
      "SELECT error_id, concept_id FROM error_concept_mappings ORDER BY error_id, concept_id",
    )
    .all() as Array<{ error_id: string; concept_id: string }>;
  const result: Record<string, string[]> = {};
  for (const row of rows) (result[row.error_id] ??= []).push(row.concept_id);
  return result;
}

function exerciseConceptIds(kp: KnowledgePoint): string[] {
  return [
    ...(kp.exercise.assessmentTags ?? []).map((tag) => tag.conceptId),
    ...(kp.conceptIds ?? []),
  ];
}

export function buildInsight(
  db: Database.Database,
  input: {
    studentId: string;
    kp: KnowledgePoint;
    submission: CodeSubmissionRecord & { id: string };
    snapshot: ExecutionSnapshot;
    evidenceBundleId: string;
    attributionId?: string | null;
    points: KnowledgePoint[];
  },
): PublicCodeInsight {
  const currentConceptId = exerciseConceptIds(input.kp)[0] ?? null;
  const currentState = currentConceptId
    ? getConceptMasteryConceptState(db, input.studentId, currentConceptId)
    : {
        mastery: 0,
        confidence: 0,
        status: "unstarted" as const,
        lastEvidenceAt: null,
      };
  const prerequisites = currentConceptId
    ? getConceptPrerequisites(currentConceptId).map((concept) => ({
        conceptId: concept.id,
        state: getConceptMasteryConceptState(db, input.studentId, concept.id),
      }))
    : [];
  const recentErrors = currentConceptId
    ? (
        db
          .prepare(
            `SELECT error_code, created_at FROM error_attributions
             WHERE student_id = ? AND concept_id = ? AND status = 'active'
             ORDER BY created_at DESC LIMIT 20`,
          )
          .all(input.studentId, currentConceptId) as Array<{
          error_code: string;
          created_at: number;
        }>
      ).map((row) => ({
        errorCode: row.error_code,
        occurredAt: row.created_at,
      }))
    : [];
  const solutionExposed = currentConceptId
    ? Boolean(
        db
          .prepare(
            `SELECT 1 FROM learning_evidence_events
              WHERE student_id = ? AND concept_id = ? AND event_type = 'solution_viewed' LIMIT 1`,
          )
          .get(input.studentId, currentConceptId),
      )
    : false;
  const recommendation = buildNextLearningActions({
    now: Date.now(),
    currentKpId: input.kp.id,
    currentConceptId,
    currentMastery: currentState,
    prerequisites,
    recentErrors,
    completedActivities: listCompletedActivities(input.studentId, db),
    activities: activityCatalog(input.points),
    currentDifficulty: input.kp.difficulty,
    solutionExposed,
    recentCodeFailed: input.snapshot.verdict !== "AC",
  });
  const setId = createNextLearningActionSet({
    studentId: input.studentId,
    submissionId: input.submission.id,
    attributionId: input.attributionId,
    inputSnapshot: {
      conceptId: currentConceptId,
      mastery: currentState.mastery,
      confidence: currentState.confidence,
      verdict: input.snapshot.verdict,
    },
    recommendation,
    db,
  });
  void setId;
  const attribution = toPublicErrorAttribution(
    getLatestAttributionForSubmission(input.submission.id, db),
  );
  const evidence = input.evidenceBundleId
    ? getEvidenceBundle(db, input.evidenceBundleId)
    : null;
  return {
    attribution,
    affectedConceptIds: attribution
      ? [attribution.conceptId]
      : currentConceptId
        ? [currentConceptId]
        : [],
    recommendation,
    warning:
      attribution?.status === "proposed"
        ? "错因置信度较低，当前只作为待确认建议，不会直接改变掌握度。"
        : attribution
          ? null
          : input.snapshot.verdict === "AC"
            ? null
            : "当前错因暂未能唯一归因，建议由教师核对。",
    evidence,
  };
}

export function getStoredCodeInsight(
  submissionId: string,
  db: Database.Database = getDb(),
): PublicCodeInsight | null {
  const submission = db
    .prepare(
      "SELECT id, verdict, evidence_bundle_id FROM code_submissions WHERE id = ?",
    )
    .get(submissionId) as
    | { id: string; verdict: string; evidence_bundle_id: string | null }
    | undefined;
  if (!submission) return null;
  const latestAttribution = getLatestAttributionForSubmission(
    submission.id,
    db,
  );
  const attribution = toPublicErrorAttribution(latestAttribution);
  const evidenceBundleId =
    latestAttribution?.evidenceBundleId ?? submission.evidence_bundle_id;
  return {
    attribution,
    affectedConceptIds: attribution ? [attribution.conceptId] : [],
    recommendation: getActionSetForSubmission(submission.id, db) ?? {
      primary: null,
      alternatives: [],
    },
    warning:
      attribution?.status === "proposed"
        ? "错因置信度较低，当前只作为待确认建议，不会直接改变掌握度。"
        : attribution
          ? null
          : submission.verdict === "AC"
            ? null
            : "当前错因暂未能唯一归因，建议由教师核对。",
    evidence: evidenceBundleId ? getEvidenceBundle(db, evidenceBundleId) : null,
  };
}

function getConceptMasteryConceptState(
  db: Database.Database,
  studentId: string,
  conceptId: string,
) {
  const row = db
    .prepare(
      `SELECT mastery, confidence, status, last_evidence_at
         FROM concept_mastery_states WHERE student_id = ? AND concept_id = ?`,
    )
    .get(studentId, conceptId) as
    | {
        mastery: number;
        confidence: number;
        status: "unstarted" | "learning" | "weak" | "proficient" | "mastered";
        last_evidence_at: number | null;
      }
    | undefined;
  return row
    ? {
        mastery: row.mastery,
        confidence: row.confidence,
        status: row.status,
        lastEvidenceAt: row.last_evidence_at,
      }
    : {
        mastery: 0,
        confidence: 0,
        status: "unstarted" as const,
        lastEvidenceAt: null,
      };
}

export async function processCodeSubmission(input: {
  studentId: string;
  kpId: string;
  code: string;
  verdict: string;
  passedCases: number;
  totalCases: number;
  totalMs?: number;
  report?: unknown;
  clientId?: string;
  hintLevel?: number;
}): Promise<{
  submissionId: string;
  insight: PublicCodeInsight;
  storedReport: Record<string, unknown> | null;
}> {
  if (input.code.length > 20000)
    throw new SubmissionValidationError("代码长度超过限制");
  if (!["AC", "WA", "RE", "TLE"].includes(input.verdict))
    throw new SubmissionValidationError("判题状态不合法");
  const kp = await getPublishedKnowledgePoint(input.kpId);
  if (!kp) throw new SubmissionValidationError("知识点不存在或未发布");
  const normalized = normalizeClientExecutionReport(
    kp,
    input.report,
    input.verdict,
    input.passedCases,
    input.totalCases,
  );
  const points = await listPublishedKnowledgePoints();
  const db = getDb();
  return db.transaction(() => {
    const submission = recordCodeSubmission(input.studentId, input.kpId, {
      code: input.code,
      verdict: normalized.snapshot.verdict,
      passedCases: normalized.passedCases,
      totalCases: normalized.totalCases,
      totalMs: input.totalMs,
      report: normalized.storedReport,
      clientId: input.clientId,
      db,
    });

    if (!normalized.storedReport) {
      return {
        submissionId: submission.id,
        storedReport: null,
        insight: {
          attribution: null,
          affectedConceptIds: [],
          recommendation: { primary: null, alternatives: [] },
          warning: "本次提交缺少完整判题报告，未参与知识追踪。",
          evidence: null,
        },
      };
    }

    if (submission.existing) {
      const existingActions = getActionSetForSubmission(submission.id, db);
      const latestAttribution = getLatestAttributionForSubmission(
        submission.id,
        db,
      );
      const existingAttribution = toPublicErrorAttribution(latestAttribution);
      return {
        submissionId: submission.id,
        storedReport: normalized.storedReport,
        insight: {
          attribution: existingAttribution,
          affectedConceptIds: existingAttribution
            ? [existingAttribution.conceptId]
            : [],
          recommendation: existingActions ?? { primary: null, alternatives: [] },
          warning:
            existingAttribution?.status === "proposed"
              ? "错因置信度较低，当前只作为待确认建议，不会直接改变掌握度。"
              : null,
          evidence: latestAttribution?.evidenceBundleId
            ? getEvidenceBundle(db, latestAttribution.evidenceBundleId)
            : null,
        },
      };
    }

    recordCodeSubmissionEvidence({
      studentId: input.studentId,
      kpId: input.kpId,
      submissionId: submission.id,
      verdict: normalized.snapshot.verdict,
      passedCases: normalized.passedCases,
      totalCases: normalized.totalCases,
      hintLevel: input.hintLevel,
      report: normalized.snapshot,
      db,
    });
    const allowedConceptIds = exerciseConceptIds(kp);
    const evidence = createEvidenceBundle(db, {
      purpose: "code_diagnosis",
      query: `${kp.title} ${kp.exercise.description}`,
      sources: retrieveKnowledge(db, {
        query: `${kp.title} ${kp.exercise.description}`,
        conceptIds: allowedConceptIds,
        topK: 5,
      }),
      executions: normalized.snapshot.cases.map((testCase) => ({
        summary: `公开用例 ${testCase.caseId}：${testCase.verdict}`,
        payload: {
          caseId: testCase.caseId,
          verdict: testCase.verdict,
          expectedOutput: testCase.expectedOutput,
          ...(testCase.actualOutput !== undefined
            ? { actualOutput: testCase.actualOutput }
            : {}),
          ...(testCase.errorType ? { errorType: testCase.errorType } : {}),
        },
      })),
    });
    attachCodeSubmissionEvidenceBundle(submission.id, evidence.id, db);
    const facts = extractExecutionFacts(normalized.snapshot);
    const proposal = chooseAttributionProposal({
      studentId: input.studentId,
      submissionId: submission.id,
      facts,
      errorConceptMappings: errorMappings(db),
      allowedConceptIds,
      evidenceBundleId: evidence.id,
    });
    let attributionId: string | null = null;
    if (proposal) {
      const attribution = createErrorAttribution({ ...proposal, db });
      attributionId = attribution.id;
    } else if (normalized.snapshot.verdict !== "AC") {
      recordUnmappedRecord({
        studentId: input.studentId,
        sourceType: "code_submission",
        sourceId: submission.id,
        reasonCode: "no_valid_error_concept_candidate",
        details: {
          factCodes: facts.map((fact) => fact.errorCode),
          kpId: input.kpId,
        },
        idempotencyKey: `personalization:unmapped:${submission.id}`,
        db,
      });
    }
    const insight = buildInsight(db, {
      studentId: input.studentId,
      kp,
      submission: {
        ...submission,
        id: submission.id,
        createdAt: Date.now(),
        code: input.code,
        verdict: normalized.snapshot.verdict,
        passedCases: normalized.passedCases,
        totalCases: normalized.totalCases,
        totalMs: input.totalMs ?? null,
      },
      snapshot: normalized.snapshot,
      evidenceBundleId: evidence.id,
      attributionId,
      points,
    });
    return {
      submissionId: submission.id,
      insight,
      storedReport: normalized.storedReport,
    };
  })();
}
