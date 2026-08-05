import { test, expect } from "@playwright/test";
import twoStackQueue from "../../content/knowledge-points/two-stack-queue.json";
import { loginAsTeacher } from "../helpers/auth";

/**
 * End-to-end coverage for the deterministic Pyodide code judge (Phase 2/4).
 * Exercises the real page (app/learn/[kpId]), a real Pyodide-in-worker
 * execution, against the published "两个栈实现队列" knowledge point — no
 * mocked LLM/API calls are involved; judging never depends on one.
 */

const SOLUTION = twoStackQueue.exercise.solution;

const BUGGY_EMPTY = SOLUTION.replace(
  "return not self.stack_in and not self.stack_out",
  "return True",
);

const INFINITE_LOOP = `class MyQueue:
    def __init__(self):
        while True:
            pass
`;

/**
 * `timeoutMs` stays tight (30s) for ordinary runs so a real performance
 * regression still fails. The infinite-loop case needs its own budget: every
 * test case has to burn the full 5s per-case timeout AND pay a fresh Pyodide
 * cold start, because the only reliable way to stop `while True: pass` is to
 * terminate and respawn the worker (lib/code-judge/runner.ts). With the four
 * cases in this exercise that is ~28s of unavoidable work, which sits close
 * enough to a 30s ceiling that running the spec in parallel tips it over.
 */
async function runCode(
  page: import("@playwright/test").Page,
  code: string,
  timeoutMs = 30000,
) {
  await page.fill('textarea[aria-label="Python 代码编辑器"]', code);
  await page.click("#kp-exercise-run");
  await expect(page.locator("#kp-exercise-run")).toHaveText("运行代码", {
    timeout: timeoutMs,
  });
}

/**
 * Every module (讲解/概念检查/编程练习) now stays mounted in the DOM once
 * visited — ModuleSwitcher toggles `visibility`, it never unmounts — so an
 * unscoped page-wide text locator can match content in a *different*,
 * currently-hidden module (e.g. "stack" in the lecture's explanation text
 * case-insensitively contains "AC"). Scope every judge-result assertion to
 * the exercise module's own root.
 */
function exercise(page: import("@playwright/test").Page) {
  return page.locator("#kp-exercise");
}

/**
 * Per-case verdict badges (`data-testid="case-verdict"`, exact text "AC" /
 * "WA" / "RE" / "TLE") — NOT a loose `text=AC` locator. That would also
 * match the code editor's own `<textarea>` (Playwright matches form-element
 * text against their *value*, and the submitted solution's value contains
 * "stack_in"/"stack_out" — "ac" is a case-insensitive substring of "st-AC-k")
 * and the overall summary badge ("Ac"cepted also contains "ac").
 */
function caseVerdicts(page: import("@playwright/test").Page) {
  return exercise(page).getByTestId("case-verdict");
}

// Serialized deliberately, overriding the config's `fullyParallel`. Every test
// here boots its own Pyodide runtime (~10MB of WASM plus a multi-second cold
// start) and one of them deliberately pegs a CPU for ~28s to force the
// timeout path. Run concurrently on a single machine they starve each other
// and fail on wall-clock rather than on behaviour — which is also why CI
// already pins `workers: 1`. This makes that requirement local to the spec
// that needs it instead of a global setting nothing explains.
test.describe.configure({ mode: "serial" });

test.describe("code judge — two-stack-queue", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsTeacher(page);
    await page.goto("/learn/two-stack-queue");
    // The exercise is no longer always on screen — it's the "编程练习" module
    // in KnowledgePointPage's full-screen module switcher (ModuleSwitcher),
    // not part of one continuously-scrolling page. Jump straight to it via
    // the expand-to-jump control rather than clicking "下一模块" twice, so
    // this doesn't silently break if a knowledge point's module order or
    // count ever changes.
    await page.getByRole("button", { name: "展开全部模块" }).click();
    await page.getByRole("button", { name: "编程练习", exact: true }).click();
  });

  test("correct solution is accepted on every case, including the hidden one", async ({
    page,
  }) => {
    await runCode(page, SOLUTION);
    await expect(caseVerdicts(page).first()).toHaveText("通过");
    // 3 visible cases + 1 hidden = 4 rows, all passed.
    await expect(caseVerdicts(page).filter({ hasText: "通过" })).toHaveCount(4);
  });

  test("unimplemented starter code is wrong answer, not a spurious timeout", async ({
    page,
  }) => {
    // Starter code is the default textarea value — just click Run.
    await page.click("#kp-exercise-run");
    await expect(page.locator("#kp-exercise-run")).toHaveText("运行代码", {
      timeout: 30000,
    });
    await expect(caseVerdicts(page).first()).toHaveText("答案错误");
  });

  test("a bug in one method fails only the case that exercises it", async ({
    page,
  }) => {
    await runCode(page, BUGGY_EMPTY);
    await expect(
      caseVerdicts(page).filter({ hasText: "答案错误" }).first(),
    ).toBeVisible();
    // basic-order, peek-does-not-remove, and the hidden interleaved case are
    // unaffected by a broken empty() — only empty-check should fail.
    await expect(caseVerdicts(page).filter({ hasText: "通过" })).toHaveCount(3);
    await expect(
      caseVerdicts(page).filter({ hasText: "答案错误" }),
    ).toHaveCount(1);
  });

  test("running the same correct solution twice produces identical case verdicts", async ({
    page,
  }) => {
    await runCode(page, SOLUTION);
    const first = await page.locator("#kp-exercise").innerText();

    await runCode(page, SOLUTION);
    const second = await page.locator("#kp-exercise").innerText();

    // Strip the timing suffix ("· 14ms") before comparing — everything else
    // (verdicts, expected/actual values) must be byte-identical.
    const stripTiming = (s: string) => s.replace(/·\s*\d+ms/g, "");
    expect(stripTiming(second)).toBe(stripTiming(first));
  });

  test("an infinite loop times out without hanging the page, and a later run recovers", async ({
    page,
  }) => {
    // Playwright's default per-test budget is 30s, which this case cannot fit
    // in: it deliberately burns four 5s per-case timeouts plus a worker
    // respawn each (~28s measured), and then runs a second, passing solution
    // to prove the page recovered.
    test.setTimeout(180_000);
    await runCode(page, INFINITE_LOOP, 90000);
    await expect(caseVerdicts(page).first()).toHaveText("超时");

    // The worker was terminated and respawned — the page must still be usable.
    await runCode(page, SOLUTION);
    await expect(caseVerdicts(page).first()).toHaveText("通过");
  });
});
