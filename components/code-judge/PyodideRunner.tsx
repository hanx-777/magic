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
  type DiagnosisResult,
} from "@/lib/code-judge/diagnose";

const VERDICT_LABEL: Record<CaseReport["verdict"], string> = {
  AC: "Accepted",
  WA: "Wrong Answer",
  RE: "Runtime Error",
  TLE: "Time Limit Exceeded",
};

const VERDICT_CLASS: Record<CaseReport["verdict"], string> = {
  AC: "bg-emerald-600 text-white",
  WA: "bg-amber-600 text-white",
  RE: "bg-red-600 text-white",
  TLE: "bg-red-600 text-white",
};

export interface PyodideRunnerProps {
  exercise: CodeConfig;
  /** Called with the judge report after every run — the persistence hook. */
  onResult?: (report: JudgeReport, submittedCode: string) => void;
  /**
   * A previously submitted solution, restored in place of `starterCode` so a
   * refresh (or a different device) does not throw away work in progress.
   */
  initialCode?: string;
  /** Optional controlled code value used by a parent workspace that spans multiple tools. */
  value?: string;
  onChange?: (code: string) => void;
  initialReport?: JudgeReport | null;
}

export function PyodideRunner({
  exercise,
  onResult,
  initialCode,
  value,
  onChange,
  initialReport,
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
  const [visibleHints, setVisibleHints] = useState(0);
  const runnerRef = useRef<PyodideJudgeRunner | null>(null);
  const prevStarterRef = useRef(exercise.starterCode);
  const [starterDrifted, setStarterDrifted] = useState(false);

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
      onResult?.(result, code);

      // Diagnosis is advisory and best-effort: the judge result above is
      // already rendered and authoritative, so a slow/failed diagnosis call
      // must never block or replace it — only add to it if it succeeds.
      if (result.verdict !== "AC") {
        setDiagnosing(true);
        diagnoseFailure(exercise, code, result)
          .then(setDiagnosis)
          .finally(() => setDiagnosing(false));
      }
    } finally {
      setRunning(false);
    }
  }, [code, exercise, onResult, running]);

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
        ariaLabel="Python code editor"
      />

      <div className="flex items-center gap-3">
        <Button id="kp-exercise-run" onClick={handleRun} disabled={running}>
          {running ? "Running…" : "Run"}
        </Button>
        {report && (
          <Badge className={VERDICT_CLASS[report.verdict]}>
            {VERDICT_LABEL[report.verdict]} · {Math.round(report.totalMs)}ms
          </Badge>
        )}
      </div>

      {report && (
        <div className="flex flex-col gap-2">
          {report.cases.map((c, i) => (
            <CaseRow key={c.caseId} index={i} result={c} />
          ))}
        </div>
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
              onClick={() => setVisibleHints((n) => n + 1)}
            >
              Show hint {visibleHints + 1}/{exercise.hints.length}
            </Button>
          )}
        </div>
      )}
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
          Case {index + 1}
          {result.isHidden ? " (hidden)" : ""}
        </span>
        <Badge
          data-testid="case-verdict"
          className={VERDICT_CLASS[result.verdict]}
        >
          {result.verdict}
        </Badge>
      </div>
      {!result.isHidden && !passed && (
        <div className="mt-2 grid gap-1 font-mono text-xs">
          <div>
            <span className="text-muted-foreground">expected: </span>
            {JSON.stringify(result.expectedOutput)}
          </div>
          {result.actualOutput !== undefined && (
            <div>
              <span className="text-muted-foreground">actual: </span>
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
