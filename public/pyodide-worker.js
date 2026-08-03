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
 * - each test case runs in a fresh Python namespace and restores added
 *   modules and builtins before the next case;
 * - `random.seed(0)` is set before every case;
 * - stdout capture is the sole source of a case's output — no other channel
 *   is compared.
 *
 * Message protocol: see lib/code-judge/protocol.ts (kept in sync by hand;
 * this file cannot import TS types since it is loaded via `importScripts`
 * from a plain <script>, not bundled by webpack/Turbopack).
 */
importScripts("https://cdn.jsdelivr.net/pyodide/v0.28.3/full/pyodide.js");

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";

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
  const harnessNamespace = pyodide.globals.get("dict")();
  const studentNamespace = pyodide.globals.get("dict")();
  try {
    await pyodide.runPythonAsync(
      [
        "import sys",
        "import random",
        "import builtins",
        "__vars = vars",
        "__tuple = tuple",
        "__setattr = setattr",
        "__delattr = delattr",
        "__baseline_modules = set(sys.modules)",
        "__baseline_builtins = dict(vars(builtins))",
        "__baseline_random = dict(__vars(random))",
        "class __LimitedWriter:",
        "    def __init__(self, limit=65536):",
        "        self.limit = limit",
        "        self.parts = []",
        "        self.size = 0",
        "    def write(self, value):",
        "        text = str(value)",
        "        remaining = max(0, self.limit - self.size)",
        "        if remaining:",
        "            piece = text[:remaining]",
        "            self.parts.append(piece)",
        "            self.size += len(piece)",
        "        return len(text)",
        "    def getvalue(self):",
        "        return ''.join(self.parts)",
        "    def flush(self):",
        "        pass",
        "random.seed(0)",
        "sys.stdout = __LimitedWriter()",
      ].join("\n"),
      { globals: harnessNamespace },
    );

    let errorMessage = null;
    let errorType = null;
    try {
      await pyodide.runPythonAsync(studentCode, { globals: studentNamespace });
      await pyodide.runPythonAsync(testSnippet, { globals: studentNamespace });
    } catch (e) {
      // Pyodide wraps Python exceptions in a PythonError whose `.message`
      // is the formatted traceback; `.type` (when present) is the Python
      // exception class name (e.g. "ValueError").
      errorMessage =
        typeof e?.message === "string"
          ? e.message.slice(0, 65536)
          : String(e).slice(0, 65536);
      errorType = typeof e?.type === "string" ? e.type : null;
    }

    const stdout = pyodide.runPython("sys.stdout.getvalue()", {
      globals: harnessNamespace,
    });
    await pyodide.runPythonAsync(
      [
        "for __module_name in __tuple(sys.modules):",
        "    if __module_name not in __baseline_modules:",
        "        del sys.modules[__module_name]",
        "for __builtin_name in __tuple(__vars(builtins)):",
        "    if __builtin_name not in __baseline_builtins:",
        "        __delattr(builtins, __builtin_name)",
        "for __builtin_name, __builtin_value in __baseline_builtins.items():",
        "    __setattr(builtins, __builtin_name, __builtin_value)",
        "for __random_name in __tuple(__vars(random)):",
        "    if __random_name not in __baseline_random:",
        "        __delattr(random, __random_name)",
        "for __random_name, __random_value in __baseline_random.items():",
        "    __setattr(random, __random_name, __random_value)",
      ].join("\n"),
      { globals: harnessNamespace },
    );
    return { stdout, errorMessage, errorType };
  } finally {
    studentNamespace.destroy();
    harnessNamespace.destroy();
  }
}

async function runTrace(studentCode, testSnippet, maxFrames) {
  const pyodide = await initPyodide();
  const namespace = pyodide.globals.get("dict")();
  namespace.set("__student_code", studentCode);
  namespace.set("__test_snippet", testSnippet);
  namespace.set("__max_frames", maxFrames);
  try {
    await pyodide.runPythonAsync(
      `
import sys
import json
import random
import builtins
from collections import deque
from itertools import islice

__vars = vars
__tuple = tuple
__setattr = setattr
__delattr = delattr
__baseline_modules = set(sys.modules)
__baseline_builtins = dict(__vars(builtins))
__baseline_random = dict(__vars(random))
__max_trace_bytes = 2 * 1024 * 1024
random.seed(0)

class __LimitedWriter:
    def __init__(self, limit=65536):
        self.limit = limit
        self.parts = []
        self.size = 0
    def write(self, value):
        text = str(value)
        remaining = max(0, self.limit - self.size)
        if remaining:
            piece = text[:remaining]
            self.parts.append(piece)
            self.size += len(piece)
        return len(text)
    def getvalue(self):
        return ''.join(self.parts)
    def flush(self):
        pass

sys.stdout = __LimitedWriter()
__trace_frames = []
__trace_payload_bytes = 0
__trace_truncated = False
__trace_error_message = None
__trace_error_type = None
__student_globals = {'__builtins__': __builtins__}

def __safe_value(value, depth=0, seen=None):
    if seen is None:
        seen = set()
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        return value[:1000]
    if depth > 3:
        return '[Depth>3]'
    identity = id(value)
    if identity in seen:
        return '[Circular]'
    seen.add(identity)
    if isinstance(value, (list, tuple, deque)):
        return [__safe_value(item, depth + 1, seen) for item in islice(iter(value), 100)]
    if isinstance(value, dict):
        return {
            str(key)[:120]: __safe_value(item, depth + 1, seen)
            for key, item in islice(value.items(), 100)
        }
    try:
        return repr(value)[:1000]
    except Exception:
        return '<unrepresentable>'

def __structures(locals_map):
    result = []
    for name, value in islice(locals_map.items(), 100):
        if name.startswith('__'):
            continue
        if isinstance(value, (list, tuple)):
            result.append({
                'id': name,
                'type': 'array',
                'label': name,
                'values': __safe_value(value),
            })
        elif isinstance(value, deque):
            result.append({
                'id': name,
                'type': 'queue',
                'label': name,
                'values': __safe_value(value),
            })
        if len(result) >= 12:
            break
    return result

def __call_stack(frame):
    result = []
    current = frame
    while current is not None and len(result) < 20:
        if current.f_code.co_filename in ('student.py', 'test.py'):
            result.append({
                'function': current.f_code.co_name,
                'line': current.f_lineno,
            })
        current = current.f_back
    result.reverse()
    return result

def __trace(frame, event, arg):
    global __trace_truncated, __trace_payload_bytes
    if frame.f_code.co_filename not in ('student.py', 'test.py'):
        return __trace
    if event not in ('line', 'call', 'return'):
        return __trace
    if __trace_truncated:
        return None
    if len(__trace_frames) >= __max_frames:
        __trace_truncated = True
        return None
    visible_locals = {
        name: __safe_value(value)
        for name, value in islice(frame.f_locals.items(), 100)
        if not name.startswith('__')
    }
    __trace_frame = {
        'line': frame.f_lineno,
        'event': event,
        'caption': ('进入函数' if event == 'call' else '返回' if event == 'return' else '执行')
            + '：' + frame.f_code.co_name + ' 第 ' + str(frame.f_lineno) + ' 行',
        'variables': visible_locals,
        'structures': __structures(frame.f_locals),
        'callStack': __call_stack(frame),
        'stdout': sys.stdout.getvalue()[:4096],
    }
    __frame_bytes = len(json.dumps(__trace_frame, ensure_ascii=False).encode('utf-8'))
    if __trace_payload_bytes + __frame_bytes > __max_trace_bytes:
        __trace_truncated = True
        return None
    __trace_payload_bytes += __frame_bytes
    __trace_frames.append(__trace_frame)
    return __trace

try:
    sys.settrace(__trace)
    exec(compile(__student_code, 'student.py', 'exec'), __student_globals, __student_globals)
    if __test_snippet:
        exec(compile(__test_snippet, 'test.py', 'exec'), __student_globals, __student_globals)
except Exception as exc:
    __trace_error_message = str(exc)[:65536]
    __trace_error_type = type(exc).__name__
finally:
    sys.settrace(None)
    for __module_name in __tuple(sys.modules):
        if __module_name not in __baseline_modules:
            del sys.modules[__module_name]
    for __builtin_name in __tuple(__vars(builtins)):
        if __builtin_name not in __baseline_builtins:
            __delattr(builtins, __builtin_name)
    for __builtin_name, __builtin_value in __baseline_builtins.items():
        __setattr(builtins, __builtin_name, __builtin_value)
    for __random_name in __tuple(__vars(random)):
        if __random_name not in __baseline_random:
            __delattr(random, __random_name)
    for __random_name, __random_value in __baseline_random.items():
        __setattr(random, __random_name, __random_value)

__trace_payload = json.dumps({
    'frames': __trace_frames,
    'stdout': sys.stdout.getvalue()[:65536],
    'errorMessage': __trace_error_message,
    'errorType': __trace_error_type,
    'truncated': __trace_truncated,
})
`,
      { globals: namespace },
    );
    return JSON.parse(namespace.get("__trace_payload"));
  } finally {
    namespace.destroy();
  }
}

self.onmessage = async (e) => {
  const { id, type } = e.data;

  if (type === "ping") {
    self.postMessage({ id, type: "pong" });
    return;
  }

  if (type === "init") {
    // Waits for Pyodide's ~4-6s cold download+init. Kept as its own message
    // (with its own generous timeout on the caller's side) so that cost is
    // never charged against a test case's execution-time budget — otherwise
    // the very first case after a (re)spawn could spuriously report TLE for
    // code that actually runs in milliseconds once ready.
    try {
      await initPyodide();
      self.postMessage({ id, type: "ready" });
    } catch (e) {
      self.postMessage({
        id,
        type: "fatal-error",
        message: String(e).slice(0, 65536),
      });
    }
    return;
  }

  if (type === "run-case") {
    const { studentCode, testSnippet } = e.data;
    try {
      const result = await runCase(studentCode, testSnippet);
      self.postMessage({ id, type: "case-result", ...result });
    } catch (e) {
      // Something outside the student's control failed (e.g. Pyodide
      // itself threw during load) — surfaced as a fatal, not a case verdict.
      self.postMessage({
        id,
        type: "fatal-error",
        message: String(e).slice(0, 65536),
      });
    }
    return;
  }

  if (type === "trace-case") {
    const { studentCode, testSnippet, maxFrames } = e.data;
    try {
      const result = await runTrace(
        studentCode,
        testSnippet,
        Math.min(Number(maxFrames) || 200, 200),
      );
      self.postMessage({ id, type: "trace-result", ...result });
    } catch (e) {
      self.postMessage({
        id,
        type: "fatal-error",
        message: String(e).slice(0, 65536),
      });
    }
  }
};
