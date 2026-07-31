'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import type { CodeConfig } from '@/lib/types/widgets';
import { PyodideJudgeRunner, type CaseReport, type JudgeReport } from '@/lib/code-judge/runner';

const VERDICT_LABEL: Record<CaseReport['verdict'], string> = {
  AC: 'Accepted',
  WA: 'Wrong Answer',
  RE: 'Runtime Error',
  TLE: 'Time Limit Exceeded',
};

const VERDICT_CLASS: Record<CaseReport['verdict'], string> = {
  AC: 'bg-emerald-600 text-white',
  WA: 'bg-amber-600 text-white',
  RE: 'bg-red-600 text-white',
  TLE: 'bg-red-600 text-white',
};

export interface PyodideRunnerProps {
  exercise: CodeConfig;
  /** Called with the judge report after every run, for the diagnosis layer (Phase 3). */
  onResult?: (report: JudgeReport, submittedCode: string) => void;
}

export function PyodideRunner({ exercise, onResult }: PyodideRunnerProps) {
  const [code, setCode] = useState(exercise.starterCode);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<JudgeReport | null>(null);
  const [visibleHints, setVisibleHints] = useState(0);
  const runnerRef = useRef<PyodideJudgeRunner | null>(null);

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
    try {
      const result = await runner.runJudge(code, exercise.testCases);
      setReport(result);
      onResult?.(result, code);
    } finally {
      setRunning(false);
    }
  }, [code, exercise.testCases, onResult, running]);

  const handleTab = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const target = e.currentTarget;
    const { selectionStart, selectionEnd, value } = target;
    const next = value.slice(0, selectionStart) + '    ' + value.slice(selectionEnd);
    setCode(next);
    requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = selectionStart + 4;
    });
  }, []);

  return (
    <div className="flex flex-col gap-4" id="kp-exercise">
      <p className="text-sm text-muted-foreground">{exercise.description}</p>

      <Textarea
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={handleTab}
        spellCheck={false}
        className="font-mono text-sm min-h-64 resize-y"
        aria-label="Python code editor"
      />

      <div className="flex items-center gap-3">
        <Button id="kp-exercise-run" onClick={handleRun} disabled={running}>
          {running ? 'Running…' : 'Run'}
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

      {exercise.hints.length > 0 && (
        <div className="flex flex-col gap-2">
          {exercise.hints.slice(0, visibleHints).map((hint, i) => (
            <p key={i} id={`kp-exercise-hint-${i}`} className="text-sm text-muted-foreground">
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
  const passed = result.verdict === 'AC';
  return (
    <div
      className={`rounded-lg border p-3 text-sm ${passed ? 'border-emerald-600/30 bg-emerald-600/5' : 'border-red-600/30 bg-red-600/5'}`}
    >
      <div className="flex items-center justify-between">
        <span className="font-medium">
          Case {index + 1}
          {result.isHidden ? ' (hidden)' : ''}
        </span>
        <Badge className={VERDICT_CLASS[result.verdict]}>{result.verdict}</Badge>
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
              {result.errorType ? `${result.errorType}: ` : ''}
              {result.errorMessage}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
