import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-session-route-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "route.db");
  process.env.SESSION_SECRET = "session-route-secret";
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function register(): Promise<string> {
  const route = await import("@/app/api/auth/register/route");
  const response = await route.POST(
    new NextRequest("http://localhost/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "session-student",
        password: "student-password",
        passwordConfirmation: "student-password",
        role: "student",
        displayName: "会话学生",
      }),
    }),
  );
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";", 1)[0].split("=", 2)[1];
}

describe("/api/auth/session", () => {
  it("returns the current identity and revokes the current session", async () => {
    const token = await register();
    const route = await import("@/app/api/auth/session/route");
    const cookie = `magic_session=${token}`;

    const current = await route.GET(
      new NextRequest("http://localhost/api/auth/session", {
        headers: { cookie },
      }),
    );
    expect(await current.json()).toMatchObject({
      success: true,
      session: { role: "student", name: "会话学生" },
    });

    const signedOut = await route.DELETE(
      new NextRequest("http://localhost/api/auth/session", {
        method: "DELETE",
        headers: { cookie },
      }),
    );
    expect(await signedOut.json()).toMatchObject({
      success: true,
      signedOut: true,
    });

    const after = await route.GET(
      new NextRequest("http://localhost/api/auth/session", {
        headers: { cookie },
      }),
    );
    expect(await after.json()).toMatchObject({ success: true, session: null });
  });
});
