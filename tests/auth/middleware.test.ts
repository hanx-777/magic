import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const ENV_KEYS = ["TEACHER_CODE", "CLASS_CODE", "ACCESS_CODE", "SESSION_SECRET"];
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
    process.env.CLASS_CODE = "class-demo";
    const { middleware } = await import("@/middleware");

    const res = await middleware(new NextRequest("http://localhost/api/progress"));
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      errorCode: "AUTH_NOT_READY",
    });
  });

  it("redirects protected pages to the configuration-aware enter page", async () => {
    process.env.CLASS_CODE = "class-demo";
    const { middleware } = await import("@/middleware");

    const res = await middleware(new NextRequest("http://localhost/learn"));

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/enter");
  });
});
