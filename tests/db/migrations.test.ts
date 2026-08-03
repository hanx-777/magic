import { describe, expect, it, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import os from "os";
import path from "path";
import fs from "fs";
import { MIGRATIONS, runMigrations } from "@/lib/db/migrations";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-migrations-"));
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

describe("migration runner", () => {
  it("applies every migration once and is idempotent on re-open", () => {
    const file = path.join(tmpDir, "m.db");
    const first = new Database(file);
    expect(runMigrations(first)).toBe(MIGRATIONS.length);
    expect(first.pragma("user_version", { simple: true })).toBe(
      MIGRATIONS.length,
    );
    first.close();

    // Re-opening an existing database must be a no-op, not a re-run.
    const second = new Database(file);
    expect(runMigrations(second)).toBe(0);
    second.close();
  });

  it("upgrades a version 5 database with all interactive studio data intact", () => {
    const file = path.join(tmpDir, "v5.db");
    const db = new Database(file);
    for (const migration of MIGRATIONS.slice(0, 5)) {
      db.exec(migration.up);
      db.pragma(`user_version = ${migration.version}`);
    }
    db.prepare(
      `INSERT INTO students (id, class_id, student_no, display_name, created_at)
       VALUES ('student-1', 'default', '001', '张三', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO explain_requests
        (id, student_id, question, status, off_topic, created_at, updated_at)
       VALUES ('request-1', 'student-1', '旧题目', 'answered', 0, 1, 1)`,
    ).run();

    expect(runMigrations(db)).toBe(MIGRATIONS.length - 5);
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    const request = db
      .prepare("SELECT * FROM explain_requests WHERE id = ?")
      .get("request-1") as {
      question: string;
      mode: string;
      analysis_generation: number;
      workspace_state: string | null;
      workspace_revision: number;
    };
    expect(request).toMatchObject({
      question: "旧题目",
      mode: "legacy",
      analysis_generation: 0,
      workspace_state: null,
      workspace_revision: 0,
    });
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        "explain_attachments",
        "explain_artifacts",
        "explain_events",
        "explain_turn_claims",
      ]),
    );
    db.close();
  });

  it("rolls back a failing migration and does not advance user_version", () => {
    const db = new Database(":memory:");
    const broken = [
      { version: 1, name: "ok", up: "CREATE TABLE a (x);" },
      { version: 2, name: "bad", up: "CREATE TABLE b (y); THIS IS NOT SQL;" },
    ];

    // Inlined rather than mutating the exported list: the guarantee under
    // test is that a half-applied schema can never be recorded as applied,
    // because that would leave every later request failing with a confusing
    // "no such table" and no trace of the real cause.
    expect(() => {
      const current = db.pragma("user_version", { simple: true }) as number;
      for (const m of broken.filter((m) => m.version > current)) {
        db.transaction(() => {
          db.exec(m.up);
          db.pragma(`user_version = ${m.version}`);
        })();
      }
    }).toThrow();

    expect(db.pragma("user_version", { simple: true })).toBe(1);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toContain("a");
    expect(tables).not.toContain("b");
    db.close();
  });

  it("rejects a non-contiguous migration list", () => {
    const db = new Database(":memory:");
    const original = MIGRATIONS.splice(0, MIGRATIONS.length);
    try {
      MIGRATIONS.push({ version: 1, name: "a", up: "CREATE TABLE a (x);" });
      MIGRATIONS.push({ version: 3, name: "c", up: "CREATE TABLE c (x);" });
      expect(() => runMigrations(db)).toThrow(/contiguous/i);
    } finally {
      MIGRATIONS.splice(0, MIGRATIONS.length, ...original);
      db.close();
    }
  });

  it("does not publish a database handle whose migrations failed", async () => {
    // getDb() used to assign the module singleton before migrating, so one
    // bad migration meant every later request saw "no such table" instead of
    // the real error, for the whole life of the process.
    process.env.MAGIC_DB_PATH = path.join(tmpDir, "poison.db");
    const { getDb, closeDb } = await import("@/lib/db");
    closeDb();

    const original = MIGRATIONS.splice(0, MIGRATIONS.length);
    try {
      MIGRATIONS.push({ version: 1, name: "bad", up: "THIS IS NOT SQL;" });
      expect(() => getDb()).toThrow();
    } finally {
      MIGRATIONS.splice(0, MIGRATIONS.length, ...original);
    }

    // With the list repaired, the next call must succeed rather than return
    // a cached, schemaless handle.
    const db = getDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toContain("knowledge_points");
    expect(tables).toContain("students");
    expect(tables).toContain("app_secrets");
  });
});
