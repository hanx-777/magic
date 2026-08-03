import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { getDb, databasePath } from "@/lib/db";

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const ATTACHMENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const ACCEPTED_ATTACHMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export interface ExplainAttachment {
  id: string;
  studentId: string;
  filePath: string;
  mimeType: "image/webp";
  sizeBytes: number;
  expiresAt: number;
  createdAt: number;
}

interface AttachmentRow {
  id: string;
  student_id: string;
  file_path: string;
  mime_type: string;
  size_bytes: number;
  expires_at: number;
  created_at: number;
}

function toAttachment(row: AttachmentRow): ExplainAttachment {
  return {
    id: row.id,
    studentId: row.student_id,
    filePath: row.file_path,
    mimeType: "image/webp",
    sizeBytes: row.size_bytes,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function explainUploadDirectory(): string {
  const configured = process.env.MAGIC_UPLOAD_DIR?.trim();
  if (configured) return configured;
  const dbFile = databasePath();
  const base =
    dbFile === ":memory:"
      ? path.join(process.cwd(), "data")
      : path.dirname(dbFile);
  return path.join(base, "explain-uploads");
}

export async function saveExplainAttachment(input: {
  studentId: string;
  mimeType: string;
  bytes: Buffer;
  now?: number;
}): Promise<ExplainAttachment> {
  if (
    !(ACCEPTED_ATTACHMENT_TYPES as readonly string[]).includes(input.mimeType)
  ) {
    throw new Error("UNSUPPORTED_IMAGE_TYPE");
  }
  if (input.bytes.byteLength === 0) throw new Error("EMPTY_IMAGE");
  if (input.bytes.byteLength > MAX_ATTACHMENT_BYTES)
    throw new Error("IMAGE_TOO_LARGE");
  const source = sharp(input.bytes);
  const metadata = await source.metadata();
  const expectedFormat = {
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
  }[input.mimeType];
  if (!metadata.format || metadata.format !== expectedFormat) {
    throw new Error("IMAGE_TYPE_MISMATCH");
  }

  const now = input.now ?? Date.now();
  const id = randomUUID();
  const directory = explainUploadDirectory();
  fs.mkdirSync(directory, { recursive: true });
  const filePath = path.join(directory, `${id}.webp`);
  const compressed = await source
    .rotate()
    .resize({
      width: 2048,
      height: 2048,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer();
  fs.writeFileSync(filePath, compressed, { flag: "wx" });

  const attachment: ExplainAttachment = {
    id,
    studentId: input.studentId,
    filePath,
    mimeType: "image/webp",
    sizeBytes: compressed.byteLength,
    expiresAt: now + ATTACHMENT_TTL_MS,
    createdAt: now,
  };
  try {
    getDb()
      .prepare(
        `INSERT INTO explain_attachments
          (id, student_id, file_path, mime_type, size_bytes, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attachment.id,
        attachment.studentId,
        attachment.filePath,
        attachment.mimeType,
        attachment.sizeBytes,
        attachment.expiresAt,
        attachment.createdAt,
      );
  } catch (error) {
    fs.rmSync(filePath, { force: true });
    throw error;
  }
  return attachment;
}

export function getExplainAttachment(id: string): ExplainAttachment | null {
  const row = getDb()
    .prepare("SELECT * FROM explain_attachments WHERE id = ?")
    .get(id) as AttachmentRow | undefined;
  return row ? toAttachment(row) : null;
}

export function getOwnedExplainAttachment(
  id: string,
  studentId: string,
  now = Date.now(),
): ExplainAttachment | null {
  const attachment = getExplainAttachment(id);
  return attachment &&
    attachment.studentId === studentId &&
    attachment.expiresAt > now
    ? attachment
    : null;
}

export function getReferencedExplainAttachment(
  id: string,
  now = Date.now(),
): ExplainAttachment | null {
  const row = getDb()
    .prepare(
      `SELECT a.* FROM explain_attachments a
        WHERE a.id = ? AND a.expires_at > ?
          AND EXISTS (
            SELECT 1 FROM explain_requests r WHERE r.attachment_id = a.id
          )`,
    )
    .get(id, now) as AttachmentRow | undefined;
  return row ? toAttachment(row) : null;
}

export function cleanupExpiredAttachments(now = Date.now()): number {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM explain_attachments WHERE expires_at <= ?")
    .all(now) as AttachmentRow[];
  if (rows.length === 0) return 0;

  db.transaction(() => {
    for (const row of rows) {
      db.prepare(
        "UPDATE explain_requests SET attachment_id = NULL WHERE attachment_id = ?",
      ).run(row.id);
      db.prepare("DELETE FROM explain_attachments WHERE id = ?").run(row.id);
    }
  })();
  for (const row of rows) fs.rmSync(row.file_path, { force: true });
  return rows.length;
}
