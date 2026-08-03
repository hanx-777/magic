import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";
import { SESSION_TTL_MS } from "@/lib/auth/session";

const ENV_KEYS = [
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
  process.env.TEACHER_CODE = "teacher-demo";
  process.env.CLASS_CODE = "class-demo";
  process.env.SESSION_SECRET = "test-secret";
  const { closeDb } = await import("@/lib/db");
  closeDb();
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

describe("/api/auth/login remember option", () => {
  it("rejects login with AUTH_NOT_READY when entry codes exist without a session secret", async () => {
    delete process.env.SESSION_SECRET;

    const res = await login({ code: "teacher-demo" });
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      errorCode: "AUTH_NOT_READY",
    });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("sets a persistent cookie by default", async () => {
    const res = await login({ code: "teacher-demo" });
    const cookie = res.headers.get("set-cookie") ?? "";

    expect(res.status).toBe(200);
    expect(cookie).toContain(`Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
  });

  it("omits Max-Age when remember is false", async () => {
    const res = await login({ code: "teacher-demo", remember: false });
    const cookie = res.headers.get("set-cookie") ?? "";

    expect(res.status).toBe(200);
    expect(cookie).toContain("magic_session=");
    expect(cookie).not.toContain("Max-Age=");
  });
});
