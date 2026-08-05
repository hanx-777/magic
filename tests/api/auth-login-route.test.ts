import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { SESSION_TTL_MS } from "@/lib/auth/session";

const ENV_KEYS = [
  "TEACHER_USERNAME",
  "TEACHER_PASSWORD",
  "TEACHER_CODE",
  "CLASS_CODE",
  "ACCESS_CODE",
  "SESSION_SECRET",
  "MAGIC_DB_PATH",
];
let saved: Record<string, string | undefined>;
let tmpDir: string;

beforeEach(async () => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  ENV_KEYS.forEach((key) => delete process.env[key]);
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-auth-login-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  process.env.SESSION_SECRET = "test-secret";
  const { closeDb } = await import("@/lib/db");
  closeDb();
  const { registerAccount } = await import("@/lib/auth/accounts");
  registerAccount({
    username: "teacher",
    password: "teacher-password",
    role: "teacher",
  });
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function login(body: unknown): Promise<Response> {
  const route = await import("@/app/api/auth/login/route");
  return route.POST(
    new NextRequest("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function loginFrom(body: unknown, ip: string): Promise<Response> {
  const route = await import("@/app/api/auth/login/route");
  return route.POST(
    new NextRequest("http://localhost/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-real-ip": ip,
      },
      body: JSON.stringify(body),
    }),
  );
}

describe("/api/auth/login remember option", () => {
  it("rejects login with AUTH_NOT_READY when entry codes exist without a session secret", async () => {
    delete process.env.SESSION_SECRET;

    const res = await login({
      username: "teacher",
      password: "teacher-password",
    });
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      errorCode: "AUTH_NOT_READY",
    });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("sets a persistent cookie by default", async () => {
    const res = await login({
      username: "teacher",
      password: "teacher-password",
    });
    const cookie = res.headers.get("set-cookie") ?? "";

    expect(res.status).toBe(200);
    expect(cookie).toContain(`Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
  });

  it("omits Max-Age when remember is false", async () => {
    const res = await login({
      username: "teacher",
      password: "teacher-password",
      remember: false,
    });
    const cookie = res.headers.get("set-cookie") ?? "";

    expect(res.status).toBe(200);
    expect(cookie).toContain("magic_session=");
    expect(cookie).not.toContain("Max-Age=");
  });

  it("does not accept legacy entry codes as account credentials", async () => {
    process.env.TEACHER_CODE = "legacy-teacher-code";
    process.env.CLASS_CODE = "legacy-class-code";
    const res = await login({ code: "legacy-teacher-code" });
    expect(res.status).toBe(400);
  });

  it("logs a student in with the roster username and keeps the student subject", async () => {
    const { upsertRoster } = await import("@/lib/students/store");
    const { setStudentPassword } = await import("@/lib/auth/accounts");
    const { getDb } = await import("@/lib/db");
    upsertRoster([{ studentNo: "S001", displayName: "学生一" }]);
    const student = getDb()
      .prepare("SELECT id FROM students WHERE student_no = ?")
      .get("S001") as { id: string };
    setStudentPassword(student.id, "student-password");

    const res = await login({ username: "s001", password: "student-password" });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      role: "student",
      name: "学生一",
    });
    expect(res.headers.get("set-cookie")).toContain("magic_session=");
  });

  it("rejects an account submitted through the wrong role entry", async () => {
    const res = await login({
      username: "teacher",
      password: "teacher-password",
      role: "student",
    });

    expect(res.status).toBe(401);
  });

  it("rejects a disabled student without deleting their records", async () => {
    const { upsertRoster } = await import("@/lib/students/store");
    const { setStudentPassword } = await import("@/lib/auth/accounts");
    const { getDb } = await import("@/lib/db");
    upsertRoster([{ studentNo: "S001", displayName: "学生一" }]);
    const db = getDb();
    const student = db
      .prepare("SELECT id FROM students WHERE student_no = ?")
      .get("S001") as { id: string };
    setStudentPassword(student.id, "student-password");
    db.prepare("UPDATE students SET disabled_at = ? WHERE id = ?").run(
      Date.now(),
      student.id,
    );

    const res = await login({ username: "S001", password: "student-password" });
    expect(res.status).toBe(401);
    expect(
      db.prepare("SELECT id FROM students WHERE id = ?").get(student.id),
    ).toBeTruthy();
  });

  it("temporarily blocks repeated failures for the same username and address", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await loginFrom(
        { username: "teacher", password: "wrong-password" },
        "192.0.2.10",
      );
      expect(res.status).toBe(401);
    }

    const blocked = await loginFrom(
      { username: "teacher", password: "teacher-password" },
      "192.0.2.10",
    );
    expect(blocked.status).toBe(429);
  });
});
