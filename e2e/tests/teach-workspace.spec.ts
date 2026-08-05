import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import baseKnowledgePoint from "../../content/knowledge-points/two-stack-queue.json";
import type { KnowledgePoint } from "../../lib/kp/types";
import { runMigrations } from "../../lib/db/migrations";
import { loginAsTeacher } from "../helpers/auth";

function makeKnowledgePoint(id: string, title: string): KnowledgePoint {
  const base = {
    ...(JSON.parse(JSON.stringify(baseKnowledgePoint)) as KnowledgePoint),
    id,
    title,
    module: "E2E 教师工作台",
    status: "draft",
  };
  return {
    ...base,
    conceptIds: ["two-stack-queue"],
    conceptCheck: base.conceptCheck.map((question) => ({
      ...question,
      assessmentTags: [
        {
          conceptId: "two-stack-queue",
          weight: 1,
          evidenceType: "comprehension" as const,
          expectedDifficulty: 3 as const,
        },
      ],
    })),
    exercise: {
      ...base.exercise,
      assessmentTags: [
        {
          conceptId: "two-stack-queue",
          weight: 1,
          evidenceType: "application" as const,
          expectedDifficulty: 3 as const,
        },
      ],
    },
  };
}

function db() {
  fs.mkdirSync(path.dirname(process.env.MAGIC_DB_PATH!), { recursive: true });
  const database = new Database(process.env.MAGIC_DB_PATH!);
  database.pragma("foreign_keys = ON");
  runMigrations(database);
  return database;
}

function insertKnowledgePoint(
  kp: KnowledgePoint,
  status: "draft" | "published" = "draft",
) {
  const database = db();
  const now = Date.now();
  database
    .prepare(
      `INSERT INTO knowledge_points
        (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      kp.id,
      status,
      kp.title,
      kp.module,
      kp.difficulty,
      JSON.stringify({ ...kp, status }),
      now,
      now,
    );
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

async function gotoTeach(page: import("@playwright/test").Page) {
  const hydrationErrors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|hydrated/i.test(message.text())
    ) {
      hydrationErrors.push(message.text());
    }
  });
  await loginAsTeacher(page);
  await page.goto("/teach", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "教师备课助手" }),
  ).toBeVisible();
  expect(hydrationErrors).toEqual([]);
}

test.describe("teacher workspace dashboard navigation", () => {
  test("recent knowledge point opens the real edit preview", async ({
    page,
  }, testInfo) => {
    const kp = makeKnowledgePoint(
      `e2e-edit-${testInfo.workerIndex}-${Date.now()}`,
      "E2E 最近内容编辑",
    );

    insertKnowledgePoint(kp, "draft");
    await gotoTeach(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: /E2E 最近内容编辑/ }).click();

    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/teach" && url.searchParams.get("editId") === kp.id,
    );
    await expect(page.getByText("重新编辑")).toBeVisible();
    await expect(page.getByText(new RegExp(`/learn/${kp.id}`))).toBeVisible();
  });

  test("recent succeeded task restores, survives refresh, publishes, then resets to blank authoring", async ({
    page,
  }, testInfo) => {
    const kp = makeKnowledgePoint(
      `e2e-task-${testInfo.workerIndex}-${Date.now()}`,
      "E2E 可恢复成功任务",
    );

    const taskId = insertSucceededGenerationTask(kp);
    await gotoTeach(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: /E2E 可恢复成功任务/ }).click();

    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/teach" && url.searchParams.get("taskId") === taskId,
    );
    await expect(page.getByRole("button", { name: "确认发布" })).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/teach" && url.searchParams.get("taskId") === taskId,
    );
    await expect(page.getByRole("button", { name: "确认发布" })).toBeVisible();

    await page.getByRole("button", { name: "确认发布" }).click();
    await expect(page.getByRole("heading", { name: "已发布" })).toBeVisible();

    await page.getByRole("button", { name: "再写一个" }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/teach" && url.search === "",
    );
    await expect(page.locator("#topic")).toHaveValue("");
    await expect(page.locator("#module")).toHaveValue("");
  });
});
