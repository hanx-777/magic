"use client";

import type { CodeTestCase } from "@/lib/types/widgets";
import type { WorkerRequestPayload, WorkerResponse } from "./protocol";
import { outputsMatch } from "./normalize";
import {
  MAX_TRACE_FRAMES,
  normalizeTraceResult,
  type CodeTraceResult,
} from "./trace";

export type CaseVerdict = "AC" | "WA" | "RE" | "TLE";

export interface CaseReport {
  caseId: string;
  description?: string;
  verdict: CaseVerdict;
  /** Omitted for hidden cases so the UI never leaks their actual output. */
  actualOutput?: string;
  expectedOutput: string;
  errorMessage?: string;
  errorType?: string;
  isHidden: boolean;
}

export interface JudgeReport {
  /** Worst verdict across all cases; AC only when every case is AC. */
  verdict: CaseVerdict;
  cases: CaseReport[];
  totalMs: number;
}

const VERDICT_SEVERITY: Record<CaseVerdict, number> = {
  AC: 0,
  WA: 1,
  RE: 2,
  TLE: 3,
};

function worstVerdict(a: CaseVerdict, b: CaseVerdict): CaseVerdict {
  return VERDICT_SEVERITY[b] > VERDICT_SEVERITY[a] ? b : a;
}

const DEFAULT_TIMEOUT_MS = 5000;
/** Generous: covers Pyodide's ~4-6s cold download+init with headroom for a slow network. */
const INIT_TIMEOUT_MS = 30000;
const WORKER_URL = "/pyodide-worker.js";

/**
 * Owns exactly one Pyodide worker at a time. A per-case timeout that fires
 * terminates the worker (the only reliable way to cut off `while True: pass`
 * in the browser) and the NEXT case respawns a fresh one — which re-pays the
 * ~4s cold-start cost, but only for submissions that actually contain an
 * infinite loop.
 *
 * Cold-start time is charged to a separate 'init' handshake (see
 * ensureReady()), never to a case's own timeout budget — otherwise the first
 * case after a (re)spawn could spuriously report TLE for code that actually
 * runs in milliseconds once Pyodide is ready.
 */
export class PyodideJudgeRunner {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    (response: WorkerResponse) => void
  >();
  private readyPromise: Promise<"ready" | "failed"> | null = null;

  /** Spawn the worker and let Pyodide start downloading, without running anything. */
  warmUp(): void {
    void this.ensureReady();
  }

  dispose(): void {
    this.resetWorker();
    this.pending.clear();
  }

  private resetWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
  }

  private ensureReady(): Promise<"ready" | "failed"> {
    if (!this.readyPromise) {
      this.readyPromise = this.send({ type: "init" }, INIT_TIMEOUT_MS).then(
        (response) => {
          if (response === "timeout" || response.type === "fatal-error") {
            this.resetWorker();
            return "failed";
          }
          return "ready";
        },
      );
    }
    return this.readyPromise;
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(WORKER_URL);
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const resolve = this.pending.get(e.data.id);
      if (resolve) {
        this.pending.delete(e.data.id);
        resolve(e.data);
      }
    };
    this.worker = worker;
    return worker;
  }

  private send(
    message: WorkerRequestPayload,
    timeoutMs: number,
  ): Promise<WorkerResponse | "timeout"> {
    const worker = this.getWorker();
    const id = this.nextId++;
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        // Cut off the runaway script and force the next case onto a clean worker.
        this.resetWorker();
        resolve("timeout");
      }, timeoutMs);

      this.pending.set(id, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response);
      });

      worker.postMessage({ id, ...message });
    });
  }

  private async runOneCase(
    studentCode: string,
    testCase: CodeTestCase,
    timeoutMs: number,
  ): Promise<CaseReport> {
    const isHidden = testCase.isHidden ?? false;
    const base = {
      caseId: testCase.id,
      description: testCase.description,
      expectedOutput: testCase.expected,
      isHidden,
    };

    const ready = await this.ensureReady();
    if (ready === "failed") {
      return {
        ...base,
        verdict: "RE",
        errorMessage: "Python 运行环境初始化失败，请重试。",
      };
    }

    const response = await this.send(
      { type: "run-case", studentCode, testSnippet: testCase.input },
      timeoutMs,
    );

    if (response === "timeout") {
      return { ...base, verdict: "TLE" };
    }
    if (response.type === "fatal-error") {
      this.resetWorker();
      return { ...base, verdict: "RE", errorMessage: response.message };
    }
    if (response.type !== "case-result") {
      // A 'run-case' request only ever gets 'case-result' or 'fatal-error'
      // back — a stray 'pong' would mean the protocol itself is broken.
      throw new Error(
        `Unexpected worker response type for run-case: ${response.type}`,
      );
    }
    if (response.errorMessage) {
      return {
        ...base,
        verdict: "RE",
        actualOutput: isHidden ? undefined : response.stdout,
        errorMessage: isHidden ? undefined : response.errorMessage,
        errorType: response.errorType ?? undefined,
      };
    }
    const pass = outputsMatch(response.stdout, testCase.expected);
    return {
      ...base,
      verdict: pass ? "AC" : "WA",
      actualOutput: isHidden ? undefined : response.stdout,
    };
  }

  /** Runs every case (does not short-circuit on the first failure) so the
   * student/diagnosis layer sees the full picture. */
  async runJudge(
    studentCode: string,
    testCases: CodeTestCase[],
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<JudgeReport> {
    const start = performance.now();
    const cases: CaseReport[] = [];
    let verdict: CaseVerdict = "AC";
    for (const testCase of testCases) {
      const result = await this.runOneCase(studentCode, testCase, timeoutMs);
      cases.push(result);
      verdict = worstVerdict(verdict, result.verdict);
    }
    return { verdict, cases, totalMs: performance.now() - start };
  }

  async traceCode(
    studentCode: string,
    testSnippet: string,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<CodeTraceResult> {
    const ready = await this.ensureReady();
    if (ready === "failed") {
      return normalizeTraceResult({
        frames: [],
        stdout: "",
        errorType: "RuntimeError",
        errorMessage: "Python 运行环境初始化失败，请重试。",
        truncated: false,
      });
    }
    const response = await this.send(
      {
        type: "trace-case",
        studentCode,
        testSnippet,
        maxFrames: MAX_TRACE_FRAMES,
      },
      timeoutMs,
    );
    if (response === "timeout") {
      return normalizeTraceResult({
        frames: [],
        stdout: "",
        errorType: "TimeoutError",
        errorMessage: "代码执行超过 5 秒，跟踪已停止。",
        truncated: true,
      });
    }
    if (response.type === "fatal-error") {
      this.resetWorker();
      return normalizeTraceResult({
        frames: [],
        stdout: "",
        errorType: "RuntimeError",
        errorMessage: response.message,
        truncated: false,
      });
    }
    if (response.type !== "trace-result") {
      throw new Error(
        `Unexpected worker response type for trace-case: ${response.type}`,
      );
    }
    return normalizeTraceResult(response);
  }
}
