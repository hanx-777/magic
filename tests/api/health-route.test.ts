import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

describe("/api/health", () => {
  it("reports ready auth state when account authentication is configured", async () => {
    process.env.SESSION_SECRET = "test-secret";
    const route = await import("@/app/api/health/route");

    const res = await route.GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.auth).toMatchObject({ gated: true, ready: true });
  });

  it("returns 503 and AUTH_NOT_READY when gated auth lacks SESSION_SECRET", async () => {
    const route = await import("@/app/api/health/route");

    const res = await route.GET();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      errorCode: "AUTH_NOT_READY",
      auth: { gated: true, ready: false },
    });
  });
});
