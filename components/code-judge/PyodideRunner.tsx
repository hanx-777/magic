"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CodeEditor } from "./CodeEditor";
import type { CodeConfig } from "@/lib/types/widgets";
import {
  PyodideJudgeRunner,
  type CaseReport,
  type JudgeReport,
} from "@/lib/code-judge/runner";
import {
  diagnoseFailure,
  diagnoseStoredSubmission,
  type DiagnosisResult,
} from "@/lib/code-judge/diagnose";
import type { CodeTestCase } from "@/lib/types/widgets";
import type { PublicCodeInsight } from "@/lib/personalization/types";

export const codeRunnerText = {
  run: "运行代码",
  running: "运行中…",
  verdict: {
    AC: "通过",
    WA: "答案错误",
    RE: "运行错误",
    TLE: "超时",
  } satisfies Record<CaseReport["verdict"], string>,
  hintButton: (next: number, total: number) => `查看第 ${next}/${total} 层提示`,
};

export function hintLevelForSubmission(visibleHints: number): number {
  return Number.isFinite(visibleHints)
    ? Math.max(0, Math.floor(visibleHints))
    : 0;
}

const VERDICT_CLASS: Record<CaseReport["verdict"], string> = {
  AC: "bg-emerald-600 text-white",
  WA: "bg-amber-600 text-white",
  RE: "bg-red-600 text-white",
  TLE: "bg-red-600 text-white",
};

export function visiblePublicTestCases(
  exercise: CodeConfig,
): Array<Pick<CodeTestCase, "id" | "input" | "expected" | "description">> {
  return exercise.testCases
    .filter((testCase) => !testCase.isHidden)
    .map(({ id, input, expected, description }) => ({
      id,
      input,
      expected,
      ...(description ? { description } : {}),
    }));
}

export interface PyodideRunnerProps {
  exercise: CodeConfig;
  /** Called with the judge report after every run — the persistence hook. */
  onResult?: (
    report: JudgeReport,
    submittedCode: string,
    context: { hintLevel: number },
  ) =>
    | void
    | { submissionId?: string; insight?: PublicCodeInsight }
    | null
    | Promise<{
        submissionId?: string;
        insight?: PublicCodeInsight;
      } | null | void>;
  onHintViewed?: (level: number) => void;
  /**
   * A previously submitted solution, restored in place of `starterCode` so a
   * refresh (or a different device) does not throw away work in progress.
   */
  initialCode?: string;
  /** Optional controlled code value used by a parent workspace that spans multiple tools. */
  value?: string;
  onChange?: (code: string) => void;
  initialReport?: JudgeReport | null;
  initialInsight?: PublicCodeInsight | null;
}

export function PyodideRunner({
  exercise,
  onResult,
  onHintViewed,
  initialCode,
  value,
  onChange,
  initialReport,
  initialInsight,
}: PyodideRunnerProps) {
  const [internalCode, setInternalCode] = useState(
    initialCode ?? exercise.starterCode,
  );
  const code = value ?? internalCode;
  const setCode = useCallback(
    (next: string) => {
      if (onChange) onChange(next);
      else setInternalCode(next);
    },
    [onChange],
  );
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<JudgeReport | null>(
    initialReport ?? null,
  );
  const [diagnosis, setDiagnosis] = useState<DiagnosisResult | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [insight, setInsight] = useState<PublicCodeInsight | null>(
    initialInsight ?? null,
  );
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [visibleHints, setVisibleHints] = useState(0);
  const runnerRef = useRef<PyodideJudgeRunner | null>(null);
  const prevStarterRef = useRef(exercise.starterCode);
  const [starterDrifted, setStarterDrifted] = useState(false);
  const publicCases = visiblePublicTestCases(exercise);

  // `code` only reads `exercise.starterCode` once, on mount (see useState
  // above) — this keeps it in sync when a teacher edits starterCode
  // afterwards, but only silently, when nothing has been typed yet (`code`
  // still equals the previous starterCode). If it's already diverged, don't
  // clobber it — surface an explicit opt-in reset instead.
  useEffect(() => {
    if (exercise.starterCode === prevStarterRef.current) return;
    if (code === prevStarterRef.current) {
      setCode(exercise.starterCode);
    } else {
      setStarterDrifted(true);
    }
    prevStarterRef.current = exercise.starterCode;
  }, [exercise.starterCode, code, setCode]);

  useEffect(() => {
    const runner = new PyodideJudgeRunner();
    runnerRef.current = runner;
    // Start the ~4s cold Pyodide load as soon as the exercise mounts, so the
    // first Run click doesn't pay that latency on top of judging.
    runner.warmUp();
    return () => runner.dispose();
  }, []);

  const handleRun = useCallback(async () => {
    const runner = runnerRef.current;
    if (!runner || running) return;
    setRunning(true);
    setDiagnosis(null);
    try {
      const result = await runner.runJudge(code, exercise.testCases);
      setReport(result);
      const acknowledgement = await onResult?.(result, code, {
        hintLevel: hintLevelForSubmission(visibleHints),
      });
      if (acknowledgement?.insight) setInsight(acknowledgement.insight);

      // Diagnosis is advisory and best-effort: the judge result above is
      // already rendered and authoritative, so a slow/failed diagnosis call
      // must never block or replace it — only add to it if it succeeds.
      if (result.verdict !== "AC") {
        setDiagnosing(true);
        const diagnosisPromise = acknowledgement?.submissionId
          ? diagnoseStoredSubmission(acknowledgement.submissionId).then(
              (nextInsight) => {
                if (nextInsight) setInsight(nextInsight);
                return null;
              },
            )
          : diagnoseFailure(exercise, code, result);
        diagnosisPromise.then(setDiagnosis).finally(() => setDiagnosing(false));
      }
    } finally {
      setRunning(false);
    }
  }, [code, exercise, onResult, running, visibleHints]);

  return (
    <div className="flex flex-col gap-4" id="kp-exercise">
      <p className="text-sm text-muted-foreground">{exercise.description}</p>

      {starterDrifted && (
        <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
          <span>起始代码已更新</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setCode(exercise.starterCode);
              prevStarterRef.current = exercise.starterCode;
              setStarterDrifted(false);
            }}
          >
            重置为最新版
          </Button>
        </div>
      )}

      <CodeEditor
        value={code}
        onChange={setCode}
        ariaLabel="Python 代码编辑器"
        className="min-h-80"
      />

      {publicCases.length > 0 && (
        <section className="rounded-lg border bg-muted/20 p-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium">公开测试</h3>
            <span className="text-xs text-muted-foreground">
              运行前可查看输入和期望输出
            </span>
          </div>
          <div className="mt-3 grid gap-2">
            {publicCases.map((testCase, index) => (
              <div
                key={testCase.id}
                className="rounded-md border bg-background p-3 text-xs"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-medium">用例 {index + 1}</span>
                  {testCase.description && (
                    <span className="text-muted-foreground">
                      {testCase.description}
                    </span>
                  )}
                </div>
                <div className="grid gap-2 font-mono sm:grid-cols-2">
                  <PreBlock label="输入" value={testCase.input} />
                  <PreBlock label="期望输出" value={testCase.expected} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button id="kp-exercise-run" onClick={handleRun} disabled={running}>
          {running ? codeRunnerText.running : codeRunnerText.run}
        </Button>
        {report && (
          <Badge className={VERDICT_CLASS[report.verdict]}>
            {codeRunnerText.verdict[report.verdict]} ·{" "}
            {Math.round(report.totalMs)}ms
          </Badge>
        )}
      </div>

      {report && (
        <section className="rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">运行结果</h3>
            <span className="text-xs text-muted-foreground">
              {report.cases.filter((c) => c.verdict === "AC").length}/
              {report.cases.length} 个用例通过
            </span>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            {report.cases.map((c, i) => (
              <CaseRow key={c.caseId} index={i} result={c} />
            ))}
          </div>
        </section>
      )}

      {report && report.verdict !== "AC" && (diagnosing || diagnosis) && (
        <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
          {diagnosing && <p className="text-muted-foreground">正在分析错因…</p>}
          {diagnosis && (
            <div className="flex flex-col gap-1.5">
              <p>
                <span className="font-medium">可能原因：</span>
                {diagnosis.likelyCause}
              </p>
              <p>
                <span className="font-medium">提示：</span>
                {diagnosis.hint}
              </p>
              <p className="text-xs text-muted-foreground">
                关联知识点：{diagnosis.knowledgePoint}
              </p>
            </div>
          )}
        </div>
      )}

      {insight &&
        (insight.attribution ||
          insight.recommendation.primary ||
          insight.warning) && (
          <CodeInsightCard
            insight={insight}
            feedbackSent={feedbackSent}
            onFeedback={async () => {
              if (!insight.attribution || feedbackSent) return;
              const response = await fetch(
                `/api/error-attributions/${encodeURIComponent(insight.attribution.id)}/feedback`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({}),
                },
              );
              if (response.ok) setFeedbackSent(true);
            }}
          />
        )}

      {exercise.hints.length > 0 && (
        <div className="flex flex-col gap-2">
          {exercise.hints.slice(0, visibleHints).map((hint, i) => (
            <p
              key={i}
              id={`kp-exercise-hint-${i}`}
              className="text-sm text-muted-foreground"
            >
              {hint}
            </p>
          ))}
          {visibleHints < exercise.hints.length && (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => {
                const next = visibleHints + 1;
                setVisibleHints(next);
                onHintViewed?.(next);
              }}
            >
              {codeRunnerText.hintButton(
                visibleHints + 1,
                exercise.hints.length,
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function CodeInsightCard({
  insight,
  feedbackSent,
  onFeedback,
}: {
  insight: PublicCodeInsight;
  feedbackSent: boolean;
  onFeedback: () => Promise<void>;
}) {
  const attribution = insight.attribution;
  return (
    <section
      className="rounded-lg border border-primary/20 bg-primary/5 p-4"
      aria-label="错因归因与下一步建议"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">错因归因与下一步</h3>
        {attribution && (
          <Badge variant="outline">
            {attribution.status === "proposed"
              ? "待确认"
              : `置信度 ${Math.round(attribution.confidence * 100)}%`}
          </Badge>
        )}
      </div>
      {attribution && (
        <div className="mt-3 space-y-1.5 text-sm">
          <p>{attribution.explanation}</p>
          <p className="text-xs text-muted-foreground">
            影响知识点：{attribution.conceptId} · 来源：
            {attribution.source === "deterministic"
              ? "确定性执行事实"
              : attribution.source === "rule"
                ? "规则归因"
                : attribution.source === "llm"
                  ? "模型辅助"
                  : "教师修正"}
          </p>
          <p className="text-xs text-muted-foreground">
            证据：{attribution.evidenceReferences.join("、") || "无"}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="px-0"
            onClick={() => void onFeedback()}
            disabled={feedbackSent}
          >
            {feedbackSent ? "已反馈给老师" : "这个诊断不准确"}
          </Button>
        </div>
      )}
      {insight.warning && (
        <p className="mt-2 text-sm text-muted-foreground">{insight.warning}</p>
      )}
      {insight.evidence && (
        <div className="mt-3 space-y-2 border-t pt-3 text-xs">
          <p className="font-medium">可追溯证据</p>
          {insight.evidence.sources.map((source) => (
            <details
              key={source.label}
              className="rounded border bg-background p-2"
            >
              <summary className="cursor-pointer">
                <span className="font-medium text-emerald-700">
                  [{source.label}] 课程知识来源
                </span>
                <span className="ml-2 text-muted-foreground">
                  {source.source.title}
                </span>
              </summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">
                {source.excerpt}
              </p>
              <p className="mt-1 text-muted-foreground">
                {source.headingPath.join(" / ") || "章节信息待补充"}
                {source.source.pageStart
                  ? ` · 第 ${source.source.pageStart}${source.source.pageEnd && source.source.pageEnd !== source.source.pageStart ? `-${source.source.pageEnd}` : ""} 页`
                  : " · 页码未提供"}
              </p>
            </details>
          ))}
          {insight.evidence.executions.map((execution) => (
            <details
              key={execution.label}
              className="rounded border border-amber-600/30 bg-amber-50/50 p-2 dark:bg-amber-950/20"
            >
              <summary className="cursor-pointer font-medium text-amber-800 dark:text-amber-200">
                [{execution.label}] 本地执行证据（客户端报告）
              </summary>
              <p className="mt-2 text-muted-foreground">{execution.summary}</p>
            </details>
          ))}
          {insight.evidence.status === "insufficient" && (
            <p className="text-muted-foreground">
              当前没有足够的课程知识库证据，以上解释需要教师核对。
            </p>
          )}
        </div>
      )}
      {insight.recommendation.primary && (
        <div className="mt-3 border-t pt-3 text-sm">
          <p className="font-medium">
            推荐下一步：{insight.recommendation.primary.why}
          </p>
          {insight.recommendation.primary.href && (
            <a
              className="mt-1 inline-block text-primary underline"
              href={insight.recommendation.primary.href}
            >
              开始学习
            </a>
          )}
          {insight.recommendation.alternatives.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              备选：
              {insight.recommendation.alternatives
                .map((item) => item.why)
                .join("；")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function PreBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[11px] text-muted-foreground">{label}</div>
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-2">
        {value}
      </pre>
    </div>
  );
}

function CaseRow({ index, result }: { index: number; result: CaseReport }) {
  const passed = result.verdict === "AC";
  return (
    <div
      className={`rounded-lg border p-3 text-sm ${passed ? "border-emerald-600/30 bg-emerald-600/5" : "border-red-600/30 bg-red-600/5"}`}
    >
      <div className="flex items-center justify-between">
        <span className="font-medium">
          用例 {index + 1}
          {result.isHidden ? "（隐藏）" : ""}
        </span>
        <Badge
          data-testid="case-verdict"
          className={VERDICT_CLASS[result.verdict]}
        >
          {codeRunnerText.verdict[result.verdict]}
        </Badge>
      </div>
      {!result.isHidden && !passed && (
        <div className="mt-2 grid gap-1 font-mono text-xs">
          <div>
            <span className="text-muted-foreground">期望输出： </span>
            {JSON.stringify(result.expectedOutput)}
          </div>
          {result.actualOutput !== undefined && (
            <div>
              <span className="text-muted-foreground">实际输出： </span>
              {JSON.stringify(result.actualOutput)}
            </div>
          )}
          {result.errorMessage && (
            <div className="whitespace-pre-wrap text-red-600">
              {result.errorType ? `${result.errorType}: ` : ""}
              {result.errorMessage}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
