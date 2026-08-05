import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { runMigrations } from "@/lib/db/migrations";
import { importKnowledgeTaxonomySeed } from "@/lib/knowledge/store";
import {
  importKnowledgeBaseDemoSeed,
  importSourceDocument,
  createEvidenceBundle,
  getEvidenceBundle,
  publishSourceRevision,
  retrieveKnowledge,
  reviewSourceRevision,
} from "@/lib/knowledge-base/store";

let tmpDir: string;
let db: Database.Database;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-kb-"));
  db = new Database(path.join(tmpDir, "kb.db"));
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  importKnowledgeTaxonomySeed(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("course knowledge source import and retrieval", () => {
  it("adds migration 13 without losing taxonomy or legacy learning data", () => {
    expect(db.pragma("user_version", { simple: true })).toBe(20);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM knowledge_concepts").get(),
    ).toMatchObject({ c: 32 });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_records'",
        )
        .get(),
    ).toMatchObject({ name: "source_records" });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_chunk_fts'",
        )
        .get(),
    ).toMatchObject({ name: "knowledge_chunk_fts" });
  });

  it("imports the non-authoritative demo draft idempotently without indexing it", () => {
    importKnowledgeBaseDemoSeed(db);
    importKnowledgeBaseDemoSeed(db);

    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS c FROM source_records WHERE source_type = 'demo'",
        )
        .get(),
    ).toMatchObject({ c: 1 });
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM knowledge_chunk_fts").get(),
    ).toMatchObject({ c: 0 });
  });

  it("imports, reviews, publishes, and retrieves Markdown chunks with Chinese and short-query fallback", () => {
    const imported = importSourceDocument(db, {
      format: "markdown",
      content:
        "# 栈与队列\n\n两个栈实现队列时，入队压入 stack_in；出队时如果 stack_out 为空，就把 stack_in 逐个弹出再压入 stack_out，从而反转顺序。\n\n## 边界\n\n空队列调用 pop 或 peek 需要显式处理。",
      conceptIds: ["two-stack-queue", "stack-lifo", "queue-fifo"],
      metadata: {
        title: "教师审核讲义：两个栈实现队列",
        authorOrOrganization: "MAGIC 教研组",
        edition: "2026 校内版",
        publisher: "MAGIC",
        year: 2026,
        chapter: "栈与队列",
        section: "队列的栈实现",
        sourceType: "teacher_material",
        copyrightStatus: "team_owned",
      },
    });

    reviewSourceRevision(db, {
      sourceId: imported.source.id,
      reviewer: "teacher-1",
      action: "approve",
      expectedVersion: imported.source.version,
    });
    publishSourceRevision(db, {
      sourceId: imported.source.id,
      expectedVersion: imported.source.version + 1,
    });

    const longQuery = retrieveKnowledge(db, {
      query: "两个栈实现队列",
      conceptIds: ["two-stack-queue"],
      topK: 5,
    });
    expect(longQuery).toHaveLength(1);
    expect(longQuery[0]).toMatchObject({
      sourceId: imported.source.id,
      conceptIds: expect.arrayContaining(["two-stack-queue"]),
    });
    const bundle = createEvidenceBundle(db, {
      purpose: "code_diagnosis",
      query: "两个栈实现队列",
      sources: longQuery,
    });
    expect(getEvidenceBundle(db, bundle.id)?.sources[0].headingPath).toEqual([
      "栈与队列",
    ]);

    const shortQuery = retrieveKnowledge(db, {
      query: "空队",
      conceptIds: ["two-stack-queue"],
      topK: 5,
    });
    expect(shortQuery[0].excerpt).toContain("空队列");
  });

  it("keeps identical chunks distinct when their sources differ", () => {
    const content = "同一段课程材料可以被不同来源分别审核和追踪。";
    const first = importSourceDocument(db, {
      format: "txt",
      content,
      conceptIds: ["stack-lifo"],
      metadata: {
        title: "来源一",
        sourceType: "teacher_material",
        copyrightStatus: "team_owned",
      },
    });
    const second = importSourceDocument(db, {
      format: "txt",
      content,
      conceptIds: ["queue-fifo"],
      metadata: {
        title: "来源二",
        sourceType: "teacher_material",
        copyrightStatus: "team_owned",
      },
    });

    expect(first.chunkCount).toBe(1);
    expect(second.chunkCount).toBe(1);
    expect(
      db
        .prepare("SELECT COUNT(*) AS c FROM knowledge_chunks WHERE text = ?")
        .get(content),
    ).toMatchObject({ c: 2 });
  });

  it("rejects unknown concepts, malformed JSON, unknown copyright, and demo publish attempts", () => {
    expect(() =>
      importSourceDocument(db, {
        format: "txt",
        content: "二分查找必须维护区间不变量。",
        conceptIds: ["not-a-real-concept"],
        metadata: {
          title: "错误概念",
          authorOrOrganization: "MAGIC",
          sourceType: "teacher_material",
          copyrightStatus: "team_owned",
        },
      }),
    ).toThrow(/unknown concept/i);

    expect(() =>
      importSourceDocument(db, {
        format: "json",
        content: "{ broken",
        conceptIds: ["binary-search-invariant"],
        metadata: {
          title: "坏 JSON",
          authorOrOrganization: "MAGIC",
          sourceType: "teacher_material",
          copyrightStatus: "team_owned",
        },
      }),
    ).toThrow(/json/i);

    const demo = importSourceDocument(db, {
      format: "txt",
      content: "这只是导入演示，不含教学结论。",
      conceptIds: ["stack-lifo"],
      metadata: {
        title: "演示来源",
        sourceType: "demo",
        copyrightStatus: "unknown",
      },
    });
    expect(() =>
      publishSourceRevision(db, {
        sourceId: demo.source.id,
        expectedVersion: demo.source.version,
      }),
    ).toThrow(/demo/i);
  });
});
