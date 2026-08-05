import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

let tmpDir: string;

describe("/api/settings/tts", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.stubEnv("SESSION_SECRET", "tts-route-secret");
    vi.stubEnv("TTS_OPENAI_API_KEY", "server-tts-secret");
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-tts-route-"));
    vi.stubEnv("MAGIC_DB_PATH", path.join(tmpDir, "route.db"));
    const auth = await import("@/lib/auth/server");
    vi.spyOn(auth, "requireRole").mockResolvedValue({
      sub: "teacher-account",
      role: "teacher",
      iat: 0,
      exp: Number.MAX_SAFE_INTEGER,
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const { closeDb } = await import("@/lib/db");
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns configured metadata without returning the TTS key", async () => {
    const route = await import("@/app/api/settings/tts/route");
    const response = await route.GET(
      new NextRequest("http://localhost/api/settings/tts"),
    );
    const body = await response.json();
    expect(body.providers[0]).toMatchObject({ id: "openai-tts" });
    expect(JSON.stringify(body)).not.toContain("server-tts-secret");
  });

  it("saves the global selection through the teacher-only route", async () => {
    const { getDb } = await import("@/lib/db");
    getDb()
      .prepare(
        `INSERT INTO user_accounts
        (id, username, password_hash, role, created_at, updated_at)
       VALUES ('teacher-account', 'teacher', 'hash', 'teacher', 1, 1)`,
      )
      .run();
    const route = await import("@/app/api/settings/tts/route");
    const response = await route.PATCH(
      new NextRequest("http://localhost/api/settings/tts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: "openai-tts",
          modelId: "gpt-4o-mini-tts",
          voice: "alloy",
          speed: 1,
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).current).toMatchObject({
      providerId: "openai-tts",
    });
  });

  it("uses a browser-supplied TTS config for a test without requiring server TTS env", async () => {
    vi.stubEnv("TTS_OPENAI_API_KEY", "");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      }),
    );
    const route = await import("@/app/api/settings/tts/route");
    const response = await route.POST(
      new NextRequest("http://localhost/api/settings/tts/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "本地配置测试",
          config: {
            providerId: "openai-tts",
            modelId: "gpt-4o-mini-tts",
            voice: "alloy",
            speed: 1,
            apiKey: "browser-key",
          },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).base64).toBeTruthy();
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining("/audio/speech"),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer browser-key",
        }),
      }),
    );
  });
});
