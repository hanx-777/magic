import { normalizeOutput } from "@/lib/code-judge/normalize";
import type { ExecutionFact, ExecutionSnapshot } from "./types";

const deterministicPriority = 10;
const diffPriority = 20;
const rulePriority = 30;

function hasSignal(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

function addFact(facts: Map<string, ExecutionFact>, fact: ExecutionFact): void {
  const existing = facts.get(fact.errorCode);
  if (!existing || fact.confidence > existing.confidence) {
    facts.set(fact.errorCode, fact);
  } else if (existing) {
    existing.caseIds = [...new Set([...existing.caseIds, ...fact.caseIds])];
    existing.evidenceRefs = [
      ...new Set([...existing.evidenceRefs, ...fact.evidenceRefs]),
    ];
  }
}

function deterministicError(errorType: string | undefined): string | null {
  if (!errorType) return null;
  if (/syntax|indentation/i.test(errorType)) return "syntax-error";
  if (/name/i.test(errorType)) return "name-error";
  if (/index/i.test(errorType)) return "index-error";
  if (/timeout/i.test(errorType)) return "timeout";
  if (/runtime|exception|error/i.test(errorType)) return "runtime-error";
  return null;
}

export function extractExecutionFacts(
  snapshot: ExecutionSnapshot,
): ExecutionFact[] {
  if (snapshot.verdict === "AC") return [];

  const facts = new Map<string, ExecutionFact>();

  if (snapshot.verdict === "TLE") {
    addFact(facts, {
      errorCode: "timeout",
      source: "deterministic",
      confidence: 0.99,
      evidenceRefs: snapshot.cases.map(
        (_, index) => `E${index + 1}` as `E${number}`,
      ),
      caseIds: snapshot.cases.map((testCase) => testCase.caseId),
      explanation: "代码执行超过限定时间。",
    });
  }

  for (const [index, testCase] of snapshot.cases.entries()) {
    const evidenceRefs = [`E${index + 1}` as `E${number}`];
    if (testCase.verdict === "TLE") {
      addFact(facts, {
        errorCode: "timeout",
        source: "deterministic",
        confidence: 0.99,
        evidenceRefs,
        caseIds: [testCase.caseId],
        explanation: "代码执行超过限定时间。",
      });
    }

    const deterministic = deterministicError(testCase.errorType);
    if (testCase.verdict === "RE" && deterministic) {
      addFact(facts, {
        errorCode: deterministic,
        source: "deterministic",
        confidence: 0.98,
        evidenceRefs,
        caseIds: [testCase.caseId],
        explanation: `${testCase.errorType ?? "运行时异常"} 出现在公开执行用例中。`,
      });
    }

    if (testCase.verdict !== "AC") {
      if (
        (testCase.verdict === "WA" || testCase.verdict === "RE") &&
        testCase.actualOutput !== undefined
      ) {
        const expected = normalizeOutput(testCase.expectedOutput);
        const actual = normalizeOutput(testCase.actualOutput);
        if (expected !== actual) {
          const compactExpected = expected.replace(/\s/g, "");
          const compactActual = actual.replace(/\s/g, "");
          addFact(facts, {
            errorCode:
              compactExpected === compactActual
                ? "output-format"
                : "wrong-output",
            source: "diff",
            confidence: 0.82,
            evidenceRefs,
            caseIds: [testCase.caseId],
            explanation:
              compactExpected === compactActual
                ? "输出内容相同，但格式或空白差异导致判题失败。"
                : "公开用例的实际输出与期望输出不一致。",
          });
        }
      }

      const context = `${testCase.description ?? ""} ${testCase.input ?? ""}`;
      if (hasSignal(context, /空输入|empty|\[\s*\]|\(\s*\)/i)) {
        addFact(facts, {
          errorCode: "empty-input",
          source: "rule",
          confidence: 0.7,
          evidenceRefs,
          caseIds: [testCase.caseId],
          explanation: "失败用例包含空输入场景。",
        });
      }
      if (hasSignal(context, /重复元素|重复值|duplicate/i)) {
        addFact(facts, {
          errorCode: "duplicate-element",
          source: "rule",
          confidence: 0.68,
          evidenceRefs,
          caseIds: [testCase.caseId],
          explanation: "失败用例包含重复元素场景。",
        });
      }
      if (hasSignal(context, /边界|最大|最小|单元素|boundary|edge/i)) {
        addFact(facts, {
          errorCode: "boundary-condition",
          source: "rule",
          confidence: 0.72,
          evidenceRefs,
          caseIds: [testCase.caseId],
          explanation: "失败用例覆盖边界条件。",
        });
      }
      if (hasSignal(context, /更新|指针|下标|left|right|update/i)) {
        addFact(facts, {
          errorCode: "incorrect-update",
          source: "rule",
          confidence: 0.66,
          evidenceRefs,
          caseIds: [testCase.caseId],
          explanation: "失败用例描述涉及状态、指针或下标更新。",
        });
      }
    }
  }

  return [...facts.values()].sort(
    (a, b) =>
      (a.source === "deterministic"
        ? deterministicPriority
        : a.source === "diff"
          ? diffPriority
          : rulePriority) -
        (b.source === "deterministic"
          ? deterministicPriority
          : b.source === "diff"
            ? diffPriority
            : rulePriority) ||
      b.confidence - a.confidence ||
      a.errorCode.localeCompare(b.errorCode),
  );
}
