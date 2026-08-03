import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

describe("Pyodide trace worker source", () => {
  it("executes student and test code in a namespace isolated from trace internals", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "public/pyodide-worker.js"),
      "utf8",
    );

    expect(source).toContain(
      "__student_globals = {'__builtins__': __builtins__}",
    );
    expect(source).toContain(
      "exec(compile(__student_code, 'student.py', 'exec'), __student_globals, __student_globals)",
    );
    expect(source).toContain(
      "exec(compile(__test_snippet, 'test.py', 'exec'), __student_globals, __student_globals)",
    );
    expect(source).not.toContain(
      "exec(compile(__student_code, 'student.py', 'exec'), globals())",
    );
  });

  it("bounds stdout and samples collections without copying the entire object", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "public/pyodide-worker.js"),
      "utf8",
    );

    expect(source).toContain("class __LimitedWriter");
    expect(source).toContain("from itertools import islice");
    expect(source).toContain("sys.stdout.getvalue()[:4096]");
    expect(source).not.toContain("list(value)[:100]");
    expect(source).not.toContain("list(value.items())[:100]");
  });

  it("restores interpreter-wide modules and builtins between executions", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "public/pyodide-worker.js"),
      "utf8",
    );

    expect(source).toContain("__baseline_modules = set(sys.modules)");
    expect(source).toMatch(
      /__baseline_builtins = dict\((?:__vars|vars)\(builtins\)\)/,
    );
    expect(source).toContain("__baseline_random = dict(__vars(random))");
    expect(source).toContain("del sys.modules[__module_name]");
    expect(source).toContain("__delattr(builtins, __builtin_name)");
    expect(source).toContain(
      "__setattr(builtins, __builtin_name, __builtin_value)",
    );
    expect(source).not.toContain("__vars(builtins).clear()");
  });

  it("caps exceptions and the aggregate trace payload", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "public/pyodide-worker.js"),
      "utf8",
    );

    expect(source).toContain("e.message.slice(0, 65536)");
    expect(source).toContain("str(exc)[:65536]");
    expect(source).toContain("__max_trace_bytes = 2 * 1024 * 1024");
    expect(source).toContain("__trace_payload_bytes + __frame_bytes");
  });
});
