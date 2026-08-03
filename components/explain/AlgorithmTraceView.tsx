"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { TraceFrame } from "@/lib/explain/studio-schema";

export function AlgorithmTraceView({
  frames,
  onCompleted,
}: {
  frames: TraceFrame[];
  onCompleted?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frame = frames[index];

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setIndex((current) => {
        if (current >= frames.length - 1) {
          setPlaying(false);
          onCompleted?.();
          return current;
        }
        return current + 1;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [frames.length, onCompleted, playing]);

  if (!frame) return null;

  const goTo = (next: number) => {
    const clamped = Math.max(0, Math.min(next, frames.length - 1));
    setIndex(clamped);
    if (clamped === frames.length - 1) onCompleted?.();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Button
          size="icon-sm"
          variant="outline"
          onClick={() => goTo(index - 1)}
          disabled={index === 0}
          aria-label="上一步"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          size="icon-sm"
          onClick={() => setPlaying((value) => !value)}
          aria-label={playing ? "暂停动画" : "播放动画"}
        >
          {playing ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="h-4 w-4" />
          )}
        </Button>
        <Button
          size="icon-sm"
          variant="outline"
          onClick={() => goTo(index + 1)}
          disabled={index === frames.length - 1}
          aria-label="下一步"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Progress
          value={((index + 1) / frames.length) * 100}
          className="min-w-20 flex-1"
        />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {index + 1}/{frames.length}
        </span>
      </div>

      <div className="min-h-20 rounded-md border-l-2 border-primary bg-muted/30 px-4 py-3">
        {frame.line && (
          <p className="text-xs text-muted-foreground">代码行 {frame.line}</p>
        )}
        <p className="mt-1 text-sm leading-relaxed">{frame.caption}</p>
      </div>

      {Object.keys(frame.variables).length > 0 && (
        <div className="overflow-x-auto border-y">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">变量</th>
                <th className="px-3 py-2 font-medium">当前值</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(frame.variables).map(([name, value]) => (
                <tr key={name} className="border-t">
                  <td className="px-3 py-2 font-mono text-xs">{name}</td>
                  <td className="max-w-96 break-all px-3 py-2 font-mono text-xs">
                    {JSON.stringify(value)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {frame.callStack && frame.callStack.length > 0 && (
        <section className="flex flex-col gap-2">
          <p className="text-xs font-medium text-muted-foreground">调用栈</p>
          <div className="flex flex-wrap gap-2">
            {frame.callStack.map((item, stackIndex) => (
              <span
                key={`${item.function}-${stackIndex}`}
                className="border px-2 py-1 font-mono text-xs"
              >
                {item.function}:{item.line}
              </span>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-col gap-4">
        {frame.structures.map((structure) => (
          <section key={structure.id} className="flex flex-col gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              {structure.label}
            </p>
            <div className="flex min-h-14 flex-wrap items-center gap-2">
              {structure.values.map((value, valueIndex) => (
                <span
                  key={valueIndex}
                  className={
                    structure.activeIndices?.includes(valueIndex)
                      ? "flex min-h-11 min-w-11 max-w-full items-center justify-center break-all border-2 border-primary bg-primary/10 px-2 font-mono text-sm"
                      : "flex min-h-11 min-w-11 max-w-full items-center justify-center break-all border bg-background px-2 font-mono text-sm"
                  }
                >
                  {String(value)}
                </span>
              ))}
            </div>
          </section>
        ))}
      </div>

      {frame.stdout && (
        <pre className="max-h-40 overflow-auto rounded-md bg-neutral-950 p-3 text-xs text-neutral-100">
          {frame.stdout}
        </pre>
      )}
    </div>
  );
}
