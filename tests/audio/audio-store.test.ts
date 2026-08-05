import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "@/lib/db/migrations";
import {
  createPendingLectureAudioAsset,
  getLectureAudioAsset,
  markLectureAudioAssetFailed,
  saveLectureAudioAsset,
} from "@/lib/audio/store";

function makeDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  runMigrations(db);
  db.prepare(
    `INSERT INTO knowledge_points
      (id, version, status, title, module, difficulty, doc, created_at, updated_at)
     VALUES ('kp-audio', 1, 'published', '讲解', '测试', 1, '{}', 1, 1)`,
  ).run();
  return db;
}

describe("lecture audio assets", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = makeDb();
  });

  it("creates a stable pending asset and deduplicates the same speech action", () => {
    const input = {
      kpId: "kp-audio",
      kpVersion: 1,
      deckType: "student" as const,
      sceneId: "scene-1",
      actionId: "speech-1",
      text: "说明二分查找。",
      providerId: "openai-tts" as const,
      modelId: "gpt-4o-mini-tts",
      voice: "alloy",
      speed: 1,
    };
    const first = createPendingLectureAudioAsset(db, input);
    const second = createPendingLectureAudioAsset(db, input);

    expect(second.id).toBe(first.id);
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM lecture_audio_assets").get(),
    ).toEqual({ count: 1 });
    expect(getLectureAudioAsset(db, first.id)).toMatchObject({
      id: first.id,
      status: "pending",
    });
  });

  it("stores ready bytes or a failed status without deleting the asset reference", () => {
    const asset = createPendingLectureAudioAsset(db, {
      kpId: "kp-audio",
      kpVersion: 1,
      deckType: "teacher",
      sceneId: "scene-1",
      actionId: "speech-1",
      text: "教师预览。",
      providerId: "glm-tts",
      modelId: "glm-tts",
      voice: "tongtong",
      speed: 1,
    });

    saveLectureAudioAsset(db, asset.id, {
      audio: new Uint8Array([4, 5]),
      format: "wav",
    });
    expect(getLectureAudioAsset(db, asset.id)).toMatchObject({
      status: "ready",
      format: "wav",
    });
    expect(
      Buffer.from(getLectureAudioAsset(db, asset.id)?.audio ?? []),
    ).toEqual(Buffer.from([4, 5]));

    markLectureAudioAssetFailed(db, asset.id, "upstream timeout");
    expect(getLectureAudioAsset(db, asset.id)).toMatchObject({
      status: "failed",
      error: "upstream timeout",
    });
  });

  it("creates a new asset when the lecture text changes", () => {
    const base = {
      kpId: "kp-audio",
      kpVersion: 1,
      deckType: "student" as const,
      sceneId: "scene-1",
      actionId: "speech-1",
      providerId: "openai-tts" as const,
      modelId: "tts-1",
      voice: "alloy",
      speed: 1,
    };
    const first = createPendingLectureAudioAsset(db, {
      ...base,
      text: "第一版。",
    });
    const second = createPendingLectureAudioAsset(db, {
      ...base,
      text: "第二版。",
    });
    expect(second.id).not.toBe(first.id);
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM lecture_audio_assets").get(),
    ).toEqual({ count: 2 });
  });
});
