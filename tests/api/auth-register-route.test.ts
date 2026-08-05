import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { NextRequest } from "next/server";

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-register-route-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "route.db");
  process.env.SESSION_SECRET = "route-secret";
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function register(
  body: unknown,
  headers?: HeadersInit,
): Promise<Response> {
  const route = await import("@/app/api/auth/register/route");
  return route.POST(
    new NextRequest("http://localhost/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

describe("/api/auth/register", () => {
  it("registers and signs in a student", async () => {
    const res = await register({
      username: "student-one",
      password: "student-password",
      passwordConfirmation: "student-password",
      role: "student",
      displayName: "学生一",
      remember: false,
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      success: true,
      role: "student",
      name: "学生一",
    });
    expect(res.headers.get("set-cookie")).toContain("magic_session=");
    expect(res.headers.get("set-cookie")).not.toContain("Max-Age=");
  });

  it("allows direct teacher registration in the trusted-network mode", async () => {
    const res = await register({
      username: "teacher-one",
      password: "teacher-password",
      passwordConfirmation: "teacher-password",
      role: "teacher",
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toMatchObject({ success: true, role: "teacher" });
  });

  it("rejects a cross-origin registration and mismatched passwords", async () => {
    const crossOrigin = await register(
      {
        username: "student-one",
        password: "student-password",
        role: "student",
      },
      { Origin: "https://evil.example" },
    );
    expect(crossOrigin.status).toBe(403);

    const mismatch = await register({
      username: "student-one",
      password: "student-password",
      passwordConfirmation: "different-password",
      role: "student",
    });
    expect(mismatch.status).toBe(400);
  });
});
