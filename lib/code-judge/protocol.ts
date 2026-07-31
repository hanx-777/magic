/**
 * Typed message protocol between the main thread and `public/pyodide-worker.js`.
 *
 * The worker file cannot import these types (it's loaded via `importScripts`
 * from a plain script tag, not bundled) — keep the two in sync by hand when
 * either side's message shape changes.
 */

export interface PingPayload {
  type: 'ping';
}

/** Waits for Pyodide's cold load; see the worker's 'init' handler. */
export interface InitPayload {
  type: 'init';
}

export interface RunCasePayload {
  type: 'run-case';
  studentCode: string;
  testSnippet: string;
}

/** The payload shapes `runner.ts` sends, before the `id` field is attached. */
export type WorkerRequestPayload = PingPayload | InitPayload | RunCasePayload;

export type PingMessage = PingPayload & { id: number };
export type InitMessage = InitPayload & { id: number };
export type RunCaseMessage = RunCasePayload & { id: number };
export type WorkerRequest = PingMessage | InitMessage | RunCaseMessage;

export interface PongResponse {
  id: number;
  type: 'pong';
}

export interface ReadyResponse {
  id: number;
  type: 'ready';
}

export interface CaseResultResponse {
  id: number;
  type: 'case-result';
  stdout: string;
  errorMessage: string | null;
  errorType: string | null;
}

export interface FatalErrorResponse {
  id: number;
  type: 'fatal-error';
  message: string;
}

export type WorkerResponse = PongResponse | ReadyResponse | CaseResultResponse | FatalErrorResponse;
