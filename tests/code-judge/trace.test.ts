import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_TRACE_DEPTH,
  MAX_TRACE_FRAMES,
  MAX_TRACE_STDOUT,
  normalizeTraceResult,
} from "@/lib/code-judge/trace";

describe("normalizeTraceResult", () => {
  it("caps frame count and stdout length", () => {
    const result = normalizeTraceResult({
      frames: Array.from({ length: MAX_TRACE_FRAMES + 5 }, (_, index) => ({
        line: index + 1,
        event: "line",
        variables: { index },
        structures: [],
        callStack: [],
        stdout: "x".repeat(MAX_TRACE_STDOUT + 10),
      })),
      stdout: "y".repeat(MAX_TRACE_STDOUT + 10),
      truncated: false,
    });

    expect(result.frames).toHaveLength(MAX_TRACE_FRAMES);
    expect(result.frames.at(-1)?.stdout).toHaveLength(MAX_TRACE_STDOUT);
    expect(result.stdout).toHaveLength(MAX_TRACE_STDOUT);
    expect(result.truncated).toBe(true);
  });

  it("truncates deeply nested and cyclic values without throwing", () => {
    const cyclic: Record<string, unknown> = { value: 1 };
    cyclic.self = cyclic;
    const deep = { a: { b: { c: { d: "hidden" } } } };

    const result = normalizeTraceResult({
      frames: [
        {
          line: 1,
          event: "line",
          variables: { cyclic, deep },
          structures: [],
          callStack: [],
        },
      ],
      stdout: "",
      truncated: false,
    });

    expect(JSON.stringify(result.frames[0].variables)).toContain("[Circular]");
    expect(JSON.stringify(result.frames[0].variables)).toContain(
      `[Depth>${MAX_TRACE_DEPTH}]`,
    );
  });

  it("keeps only valid call-stack and structure fields", () => {
    const result = normalizeTraceResult({
      frames: [
        {
          line: 7,
          event: "call",
          variables: { nums: [1, 2, 3] },
          structures: [
            {
              id: "nums",
              type: "array",
              label: "nums",
              values: [1, 2, 3],
              activeIndices: [1],
            },
            { id: "bad", type: "html", label: "bad", values: [] },
          ],
          callStack: [
            { function: "search", line: 7 },
            { function: 42, line: "bad" },
          ],
        },
      ],
      stdout: "",
      truncated: false,
    });

    expect(result.frames[0].callStack).toEqual([
      { function: "search", line: 7 },
    ]);
    expect(result.frames[0].structures).toHaveLength(1);
  });
});

describe("PyodideJudgeRunner.traceCode", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends a trace request and normalizes the worker response", async () => {
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      terminate() {}
      postMessage(message: { id: number; type: string }) {
        queueMicrotask(() => {
          if (message.type === "init") {
            this.onmessage?.({
              data: { id: message.id, type: "ready" },
            } as MessageEvent);
            return;
          }
          this.onmessage?.({
            data: {
              id: message.id,
              type: "trace-result",
              frames: Array.from(
                { length: MAX_TRACE_FRAMES + 2 },
                (_, index) => ({
                  line: index + 1,
                  event: "line",
                  variables: { index },
                  structures: [],
                  callStack: [],
                }),
              ),
              stdout: "ok",
              truncated: false,
            },
          } as MessageEvent);
        });
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    const { PyodideJudgeRunner } = await import("@/lib/code-judge/runner");
    const runner = new PyodideJudgeRunner();

    const result = await runner.traceCode("print('ok')", "", 5000);

    expect(result.frames).toHaveLength(MAX_TRACE_FRAMES);
    expect(result.stdout).toBe("ok");
    expect(result.truncated).toBe(true);
    runner.dispose();
  });
});
