import { createHash } from "node:crypto";
import type DatabaseType from "better-sqlite3";
import type { TTSProviderId, TTSGenerationResult } from "./types";

export type LectureDeckType = "student" | "teacher";
export type LectureAudioAssetStatus = "pending" | "ready" | "failed";

export interface LectureAudioAssetInput {
  kpId: string;
  kpVersion: number;
  deckType: LectureDeckType;
  sceneId: string;
  actionId: string;
  text: string;
  providerId: TTSProviderId;
  modelId: string;
  voice: string;
  speed: number;
}

export interface LectureAudioAsset {
  id: string;
  kpId: string;
  kpVersion: number;
  deckType: LectureDeckType;
  sceneId: string;
  actionId: string;
  textChecksum: string;
  providerId: string;
  modelId: string;
  voice: string;
  speed: number;
  format: string | null;
  audio: Uint8Array | null;
  status: LectureAudioAssetStatus;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

type AudioRow = {
  id: string;
  kp_id: string;
  kp_version: number;
  deck_type: LectureDeckType;
  scene_id: string;
  action_id: string;
  text_checksum: string;
  provider_id: string;
  model_id: string;
  voice: string;
  speed: number;
  format: string | null;
  audio: Buffer | null;
  status: LectureAudioAssetStatus;
  error: string | null;
  created_at: number;
  updated_at: number;
};

function checksum(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function getLectureAudioAssetId(input: LectureAudioAssetInput): string {
  const textChecksum = checksum(input.text);
  const key = [
    input.kpId,
    input.kpVersion,
    input.deckType,
    input.sceneId,
    input.actionId,
    textChecksum,
    input.providerId,
    input.modelId,
    input.voice,
    input.speed,
  ].join("|");
  return `lecture-audio-${createHash("sha256").update(key).digest("hex").slice(0, 40)}`;
}

export function createPendingLectureAudioAsset(
  db: DatabaseType.Database,
  input: LectureAudioAssetInput,
): LectureAudioAsset {
  const now = Date.now();
  const textChecksum = checksum(input.text);
  const id = getLectureAudioAssetId(input);
  db.prepare(
    `INSERT OR IGNORE INTO lecture_audio_assets
      (id, kp_id, kp_version, deck_type, scene_id, action_id, text_checksum,
       provider_id, model_id, voice, speed, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    id,
    input.kpId,
    input.kpVersion,
    input.deckType,
    input.sceneId,
    input.actionId,
    textChecksum,
    input.providerId,
    input.modelId,
    input.voice,
    input.speed,
    now,
    now,
  );
  const result = getLectureAudioAsset(db, id);
  if (!result) throw new Error(`Lecture audio asset was not created: ${id}`);
  return result;
}

export function getLectureAudioAsset(
  db: DatabaseType.Database,
  id: string,
): LectureAudioAsset | null {
  const row = db
    .prepare("SELECT * FROM lecture_audio_assets WHERE id = ?")
    .get(id) as AudioRow | undefined;
  return row ? toAsset(row) : null;
}

export function saveLectureAudioAsset(
  db: DatabaseType.Database,
  id: string,
  result: TTSGenerationResult,
): void {
  const now = Date.now();
  const changed = db
    .prepare(
      `UPDATE lecture_audio_assets
          SET audio = ?, format = ?, status = 'ready', error = NULL, updated_at = ?
        WHERE id = ?`,
    )
    .run(Buffer.from(result.audio), result.format, now, id);
  if (changed.changes !== 1)
    throw new Error(`Lecture audio asset not found: ${id}`);
}

export function markLectureAudioAssetFailed(
  db: DatabaseType.Database,
  id: string,
  error: string,
): void {
  const changed = db
    .prepare(
      `UPDATE lecture_audio_assets
          SET status = 'failed', error = ?, updated_at = ?
        WHERE id = ?`,
    )
    .run(error.slice(0, 1000), Date.now(), id);
  if (changed.changes !== 1)
    throw new Error(`Lecture audio asset not found: ${id}`);
}

function toAsset(row: AudioRow): LectureAudioAsset {
  return {
    id: row.id,
    kpId: row.kp_id,
    kpVersion: row.kp_version,
    deckType: row.deck_type,
    sceneId: row.scene_id,
    actionId: row.action_id,
    textChecksum: row.text_checksum,
    providerId: row.provider_id,
    modelId: row.model_id,
    voice: row.voice,
    speed: row.speed,
    format: row.format,
    audio: row.audio ? new Uint8Array(row.audio) : null,
    status: row.status,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
