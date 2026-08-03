import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import baseKnowledgePoint from '../../content/knowledge-points/two-stack-queue.json';
import type { KnowledgePoint } from '../../lib/kp/types';

function makeKnowledgePoint(id: string, title: string): KnowledgePoint {
  return {
    ...(JSON.parse(JSON.stringify(baseKnowledgePoint)) as KnowledgePoint),
    id,
    title,
    module: 'E2E 教师工作台',
    status: 'draft',
  };
}

function db() {
  fs.mkdirSync(path.dirname(process.env.MAGIC_DB_PATH!), { recursive: true });
  return new Database(process.env.MAGIC_DB_PATH!);
}

function insertKnowledgePoint(kp: KnowledgePoint, status: 'draft' | 'published' = 'draft') {
  const database = db();
  const now = Date.now();
  database
    .prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(kp.id, status, kp.title, kp.module, kp.difficulty, JSON.stringify({ ...kp, status }), now, now);
  database.close();
}

function insertSucceededGenerationTask(kp: KnowledgePoint) {
  const database = db();
  const id = randomUUID();
  const now = Date.now();
  database
    .prepare(
      `INSERT INTO generation_tasks
        (id, status, stage, topic, module, difficulty_hint, partial_result, result, error, created_at, updated_at)
       VALUES (?, 'succeeded', 'done', ?, ?, NULL, NULL, ?, NULL, ?, ?)`,
    )
    .run(
      id,
      kp.title,
      kp.module,
      JSON.stringify({ knowledgePoint: kp, idRenamed: false, baseId: kp.id }),
      now,
      now,
    );
  database.close();
  return id;
}

async function gotoTeach(page: import('@playwright/test').Page) {
  await page.goto('/teach', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: '教师备课助手' })).toBeVisible();
}

test.describe('teacher workspace dashboard navigation', () => {
  test('recent knowledge point opens the real edit preview', async ({ page }, testInfo) => {
    const kp = makeKnowledgePoint(`e2e-edit-${testInfo.workerIndex}-${Date.now()}`, 'E2E 最近内容编辑');

    await gotoTeach(page);
    insertKnowledgePoint(kp, 'draft');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: /E2E 最近内容编辑/ }).click();

    await expect(page).toHaveURL((url) => url.pathname === '/teach' && url.searchParams.get('editId') === kp.id);
    await expect(page.getByText('重新编辑')).toBeVisible();
    await expect(page.getByText(`学生打开 /learn/${kp.id} 会看到这个页面`)).toBeVisible();
  });

  test('recent succeeded task restores, survives refresh, publishes, then resets to blank authoring', async ({
    page,
  }, testInfo) => {
    const kp = makeKnowledgePoint(
      `e2e-task-${testInfo.workerIndex}-${Date.now()}`,
      'E2E 可恢复成功任务',
    );

    await gotoTeach(page);
    const taskId = insertSucceededGenerationTask(kp);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: /E2E 可恢复成功任务/ }).click();

    await expect(page).toHaveURL((url) => url.pathname === '/teach' && url.searchParams.get('taskId') === taskId);
    await expect(page.getByText(`学生打开 /learn/${kp.id} 会看到这个页面`)).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL((url) => url.pathname === '/teach' && url.searchParams.get('taskId') === taskId);
    await expect(page.getByText(`学生打开 /learn/${kp.id} 会看到这个页面`)).toBeVisible();

    await page.getByRole('button', { name: '确认发布' }).click();
    await expect(page.getByRole('heading', { name: '已发布' })).toBeVisible();

    await page.getByRole('button', { name: '再写一个' }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/teach' && url.search === '');
    await expect(page.locator('#topic')).toHaveValue('');
    await expect(page.locator('#module')).toHaveValue('');
  });
});
