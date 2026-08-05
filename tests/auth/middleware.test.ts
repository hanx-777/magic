import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const ENV_KEYS = [
  "TEACHER_CODE",
  "CLASS_CODE",
  "ACCESS_CODE",
  "SESSION_SECRET",
];
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  ENV_KEYS.forEach((key) => delete process.env[key]);
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("auth middleware readiness", () => {
  it("returns AUTH_NOT_READY for protected APIs when gated auth lacks SESSION_SECRET", async () => {
    const { middleware } = await import("@/middleware");

    const res = await middleware(
      new NextRequest("http://localhost/api/progress"),
    );
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      errorCode: "AUTH_NOT_READY",
    });
  });

  it("lets protected requests reach the server-side session guard", async () => {
    process.env.SESSION_SECRET = "test-secret";
    const { middleware } = await import("@/middleware");

    const res = await middleware(new NextRequest("http://localhost/learn"));

    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("clears a legacy signed cookie while preserving the request flow", async () => {
    const { middleware } = await import("@/middleware");
    const res = await middleware(
      new NextRequest("http://localhost/enter", {
        headers: { cookie: "magic_session=legacy.payload.signature" },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("magic_session=");
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
