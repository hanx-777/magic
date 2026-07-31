import { test, expect } from '@playwright/test';
import twoStackQueue from '../../content/knowledge-points/two-stack-queue.json';

/**
 * End-to-end coverage for the deterministic Pyodide code judge (Phase 2/4).
 * Exercises the real page (app/learn/[kpId]), a real Pyodide-in-worker
 * execution, against the published "两个栈实现队列" knowledge point — no
 * mocked LLM/API calls are involved; judging never depends on one.
 */

const SOLUTION = twoStackQueue.exercise.solution;

const BUGGY_EMPTY = SOLUTION.replace('return not self.stack_in and not self.stack_out', 'return True');

const INFINITE_LOOP = `class MyQueue:
    def __init__(self):
        while True:
            pass
`;

async function runCode(page: import('@playwright/test').Page, code: string) {
  await page.fill('textarea[aria-label="Python code editor"]', code);
  await page.click('#kp-exercise-run');
  await expect(page.locator('#kp-exercise-run')).toHaveText('Run', { timeout: 30000 });
}

test.describe('code judge — two-stack-queue', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/learn/two-stack-queue');
  });

  test('correct solution is Accepted on every case, including the hidden one', async ({ page }) => {
    await runCode(page, SOLUTION);
    await expect(page.getByText('Accepted', { exact: false })).toBeVisible();
    // 3 visible cases + 1 hidden = 4 rows, all AC.
    await expect(page.locator('text=AC')).toHaveCount(4);
  });

  test('unimplemented starter code is Wrong Answer, not a spurious timeout', async ({ page }) => {
    // Starter code is the default textarea value — just click Run.
    await page.click('#kp-exercise-run');
    await expect(page.locator('#kp-exercise-run')).toHaveText('Run', { timeout: 30000 });
    await expect(page.getByText('Wrong Answer', { exact: false })).toBeVisible();
  });

  test('a bug in one method fails only the case that exercises it', async ({ page }) => {
    await runCode(page, BUGGY_EMPTY);
    await expect(page.getByText('Wrong Answer', { exact: false })).toBeVisible();
    // basic-order, peek-does-not-remove, and the hidden interleaved case are
    // unaffected by a broken empty() — only empty-check should fail.
    await expect(page.locator('text=AC')).toHaveCount(3);
    await expect(page.locator('text=WA')).toHaveCount(1);
  });

  test('running the same correct solution twice produces identical case verdicts', async ({ page }) => {
    await runCode(page, SOLUTION);
    const first = await page.locator('#kp-exercise').innerText();

    await runCode(page, SOLUTION);
    const second = await page.locator('#kp-exercise').innerText();

    // Strip the timing suffix ("· 14ms") before comparing — everything else
    // (verdicts, expected/actual values) must be byte-identical.
    const stripTiming = (s: string) => s.replace(/·\s*\d+ms/g, '');
    expect(stripTiming(second)).toBe(stripTiming(first));
  });

  test('an infinite loop times out without hanging the page, and a later run recovers', async ({
    page,
  }) => {
    await runCode(page, INFINITE_LOOP);
    await expect(page.getByText('Time Limit Exceeded', { exact: false })).toBeVisible();

    // The worker was terminated and respawned — the page must still be usable.
    await runCode(page, SOLUTION);
    await expect(page.getByText('Accepted', { exact: false })).toBeVisible();
  });
});
