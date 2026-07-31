/**
 * Deterministic Python code judge — Pyodide execution harness.
 *
 * Runs as a classic Web Worker (no DOM, no parent access) so a student's
 * code can never reach the app's cookies/localStorage/DOM even without an
 * iframe sandbox. Chosen over a sandboxed <iframe srcDoc> specifically
 * because the only reliable way to cut off an infinite loop in the browser
 * is `worker.terminate()` — killing an iframe would also discard the ~10MB
 * Pyodide runtime it just downloaded, which is unacceptable for repeated
 * submissions in one session.
 *
 * Determinism contract:
 * - each test case runs in a FRESH Python namespace (not a fresh interpreter
 *   — that would cost seconds; a fresh dict costs microseconds) so one
 *   case's module-level state can never leak into the next;
 * - `random.seed(0)` is set before every case;
 * - stdout capture is the sole source of a case's output — no other channel
 *   is compared.
 *
 * Message protocol: see lib/code-judge/protocol.ts (kept in sync by hand;
 * this file cannot import TS types since it is loaded via `importScripts`
 * from a plain <script>, not bundled by webpack/Turbopack).
 */
importScripts('https://cdn.jsdelivr.net/pyodide/v0.28.3/full/pyodide.js');

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/';

let pyodideReadyPromise = null;

function initPyodide() {
  if (!pyodideReadyPromise) {
    pyodideReadyPromise = loadPyodide({ indexURL: PYODIDE_INDEX_URL });
  }
  return pyodideReadyPromise;
}

/**
 * Execute `studentCode` then `testSnippet` in one fresh namespace, with
 * stdout captured across both. Returns exactly one of stdout (success) or
 * error (the first exception's message + type, from whichever of the two
 * snippets raised).
 */
async function runCase(studentCode, testSnippet) {
  const pyodide = await initPyodide();
  const namespace = pyodide.globals.get('dict')();
  try {
    await pyodide.runPythonAsync(
      ['import sys', 'import io', 'import random', 'random.seed(0)', 'sys.stdout = io.StringIO()'].join(
        '\n',
      ),
      { globals: namespace },
    );

    let errorMessage = null;
    let errorType = null;
    try {
      await pyodide.runPythonAsync(studentCode, { globals: namespace });
      await pyodide.runPythonAsync(testSnippet, { globals: namespace });
    } catch (e) {
      // Pyodide wraps Python exceptions in a PythonError whose `.message`
      // is the formatted traceback; `.type` (when present) is the Python
      // exception class name (e.g. "ValueError").
      errorMessage = typeof e?.message === 'string' ? e.message : String(e);
      errorType = typeof e?.type === 'string' ? e.type : null;
    }

    const stdout = pyodide.runPython('sys.stdout.getvalue()', { globals: namespace });
    return { stdout, errorMessage, errorType };
  } finally {
    namespace.destroy();
  }
}

self.onmessage = async (e) => {
  const { id, type } = e.data;

  if (type === 'ping') {
    self.postMessage({ id, type: 'pong' });
    return;
  }

  if (type === 'init') {
    // Waits for Pyodide's ~4-6s cold download+init. Kept as its own message
    // (with its own generous timeout on the caller's side) so that cost is
    // never charged against a test case's execution-time budget — otherwise
    // the very first case after a (re)spawn could spuriously report TLE for
    // code that actually runs in milliseconds once ready.
    try {
      await initPyodide();
      self.postMessage({ id, type: 'ready' });
    } catch (e) {
      self.postMessage({ id, type: 'fatal-error', message: String(e) });
    }
    return;
  }

  if (type === 'run-case') {
    const { studentCode, testSnippet } = e.data;
    try {
      const result = await runCase(studentCode, testSnippet);
      self.postMessage({ id, type: 'case-result', ...result });
    } catch (e) {
      // Something outside the student's control failed (e.g. Pyodide
      // itself threw during load) — surfaced as a fatal, not a case verdict.
      self.postMessage({ id, type: 'fatal-error', message: String(e) });
    }
  }
};
