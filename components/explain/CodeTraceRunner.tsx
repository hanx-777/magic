"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, Loader2 } from "lucide-react";
import { AlgorithmTraceView } from "./AlgorithmTraceView";
import { CodeEditor } from "@/components/code-judge/CodeEditor";
import { PyodideJudgeRunner } from "@/lib/code-judge/runner";
import type { CodeTraceResult } from "@/lib/code-judge/trace";
import { Button } from "@/components/ui/button";

export function CodeTraceRunner({
  code,
  onCodeChange,
  testSnippet,
  focus,
  onCompleted,
}: {
  code: string;
  onCodeChange: (code: string) => void;
  testSnippet: string;
  focus: string;
  onCompleted?: () => void;
}) {
  const runnerRef = useRef<PyodideJudgeRunner | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CodeTraceResult | null>(null);

  useEffect(() => {
    const runner = new PyodideJudgeRunner();
    runnerRef.current = runner;
    runner.warmUp();
    return () => runner.dispose();
  }, []);

  const trace = async () => {
    if (!runnerRef.current || running || !code.trim()) return;
    setRunning(true);
    try {
      const next = await runnerRef.current.traceCode(code, testSnippet);
      setResult(next);
      if (next.frames.length > 0) onCompleted?.();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{focus}</p>
      <CodeEditor
        value={code}
        onChange={onCodeChange}
        ariaLabel="Python trace code editor"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void trace()} disabled={running || !code.trim()}>
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Activity className="h-4 w-4" />
          )}
          {running ? "正在跟踪…" : "跟踪执行"}
        </Button>
        <code className="max-w-full truncate bg-muted px-2 py-1 text-xs">
          测试片段：{testSnippet || "（直接运行代码）"}
        </code>
      </div>

      {result?.errorMessage && (
        <pre className="max-h-44 overflow-auto whitespace-pre-wrap border-l-2 border-red-500 bg-red-500/5 p-3 text-xs text-red-700 dark:text-red-300">
          {result.errorType ? `${result.errorType}: ` : ""}
          {result.errorMessage}
        </pre>
      )}
      {result && result.frames.length > 0 && (
        <AlgorithmTraceView frames={result.frames} onCompleted={onCompleted} />
      )}
      {result?.truncated && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          跟踪达到 200 帧上限，已停止继续记录。
        </p>
      )}
    </div>
  );
}
