import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runMigrations } from "@/lib/db/migrations";

describe("global lecture TTS settings", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.stubEnv("TTS_OPENAI_API_KEY", "server-key");
  });

  it("accepts only a configured provider, known model, known voice, and safe speed", async () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    const { setGlobalLectureTTSConfig } =
      await import("@/lib/audio/settings-store");

    const saved = setGlobalLectureTTSConfig(db, {
      providerId: "openai-tts",
      modelId: "gpt-4o-mini-tts",
      voice: "alloy",
      speed: 1.1,
    });
    expect(saved).toMatchObject({
      providerId: "openai-tts",
      modelId: "gpt-4o-mini-tts",
      voice: "alloy",
    });

    expect(() =>
      setGlobalLectureTTSConfig(db, {
        providerId: "openai-tts",
        modelId: "not-a-model",
        voice: "alloy",
        speed: 1,
      }),
    ).toThrow(/model/i);

    expect(() =>
      setGlobalLectureTTSConfig(db, {
        providerId: "openai-tts",
        modelId: "gpt-4o-mini-tts",
        voice: "alloy",
        speed: 9,
      }),
    ).toThrow(/speed/i);
    db.close();
  });

  it("accepts an operator allowlisted model outside the built-in catalog", async () => {
    vi.stubEnv("TTS_OPENAI_MODELS", "lesson-voice-v1");
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    runMigrations(db);
    db.prepare(
      `INSERT INTO user_accounts
        (id, username, password_hash, role, created_at, updated_at)
       VALUES ('teacher-1', 'teacher', 'hash', 'teacher', 1, 1)`,
    ).run();
    const { setGlobalLectureTTSConfig } =
      await import("@/lib/audio/settings-store");

    expect(
      setGlobalLectureTTSConfig(
        db,
        {
          providerId: "openai-tts",
          modelId: "lesson-voice-v1",
          voice: "alloy",
          speed: 1,
        },
        "teacher-1",
      ),
    ).toMatchObject({ modelId: "lesson-voice-v1" });
    db.close();
  });
});
