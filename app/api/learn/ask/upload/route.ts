import fs from "fs";
import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/server/api-response";
import { getSessionFromRequest } from "@/lib/auth/server";
import { authDisabled } from "@/lib/auth/session";
import { isStudentActive } from "@/lib/students/store";
import {
  ACCEPTED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  cleanupExpiredAttachments,
  getOwnedExplainAttachment,
  getReferencedExplainAttachment,
  saveExplainAttachment,
} from "@/lib/explain/attachments";

async function requireStudent(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || authDisabled() || session.role !== "student") return null;
  if (!isStudentActive(session.sub)) return null;
  return session;
}

async function readImageBytes(req: NextRequest): Promise<Buffer> {
  if (!req.body) throw new Error("EMPTY_IMAGE");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ATTACHMENT_BYTES) {
        await reader.cancel();
        throw new Error("IMAGE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) throw new Error("EMPTY_IMAGE");
  return Buffer.concat(chunks, total);
}

export async function POST(req: NextRequest) {
  const session = await requireStudent(req);
  if (!session) return apiError("INVALID_REQUEST", 401, "请先使用学生身份登录");
  cleanupExpiredAttachments();
  const contentType = req.headers.get("content-type")?.split(";")[0]?.trim();
  if (
    !contentType ||
    !(ACCEPTED_ATTACHMENT_TYPES as readonly string[]).includes(contentType)
  ) {
    return apiError("INVALID_REQUEST", 400, "仅支持 JPEG、PNG 或 WebP 图片");
  }
  const contentLength = Number(req.headers.get("content-length"));
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_ATTACHMENT_BYTES
  ) {
    return apiError("INVALID_REQUEST", 400, "图片不能超过 8MB");
  }

  let bytes: Buffer;
  try {
    bytes = await readImageBytes(req);
  } catch (error) {
    return apiError(
      "INVALID_REQUEST",
      400,
      error instanceof Error && error.message === "IMAGE_TOO_LARGE"
        ? "图片不能超过 8MB"
        : "图片上传格式错误",
    );
  }

  try {
    const attachment = await saveExplainAttachment({
      studentId: session.sub,
      mimeType: contentType,
      bytes,
    });
    return apiSuccess(
      {
        attachment: {
          id: attachment.id,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          expiresAt: attachment.expiresAt,
          url: `/api/learn/ask/upload?id=${encodeURIComponent(attachment.id)}`,
        },
      },
      201,
    );
  } catch {
    return apiError("INVALID_REQUEST", 400, "图片无法读取，请换一张重试");
  }
}

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || authDisabled())
    return apiError("INVALID_REQUEST", 401, "请先登录");
  if (session.role === "student" && !isStudentActive(session.sub)) {
    return apiError("INVALID_REQUEST", 403, "该学号已停用，请联系老师");
  }
  cleanupExpiredAttachments();
  const id = req.nextUrl.searchParams.get("id");
  const attachment = id
    ? session.role === "teacher"
      ? getReferencedExplainAttachment(id)
      : session.role === "student"
        ? getOwnedExplainAttachment(id, session.sub)
        : null
    : null;
  if (!attachment) return apiError("INVALID_REQUEST", 404, "图片不存在");

  return new Response(new Uint8Array(fs.readFileSync(attachment.filePath)), {
    headers: {
      "Content-Type": attachment.mimeType,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
