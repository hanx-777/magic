import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir: string;

beforeEach(async () => {
  vi.restoreAllMocks();
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-attachments-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  process.env.MAGIC_UPLOAD_DIR = path.join(tmpDir, "uploads");
  process.env.TEACHER_CODE = "teacher";
  process.env.CLASS_CODE = "class";
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_UPLOAD_DIR;
  delete process.env.TEACHER_CODE;
  delete process.env.CLASS_CODE;
});

async function seedStudent(no = "001") {
  const students = await import("@/lib/students/store");
  students.upsertRoster([{ studentNo: no, displayName: `学生${no}` }]);
  return students.findStudentByNumber(no)!;
}

async function mockStudentSession(studentId: string) {
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "getSessionFromRequest").mockResolvedValue({
    sub: studentId,
    role: "student",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
}

async function mockTeacherSession() {
  const server = await import("@/lib/auth/server");
  vi.spyOn(server, "getSessionFromRequest").mockResolvedValue({
    sub: "teacher",
    role: "teacher",
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

describe("explain attachments", () => {
  it("serves an image to its owner and, once attached to a question, a teacher", async () => {
    const owner = await seedStudent("001");
    await mockStudentSession(owner.id);
    const { NextRequest } = await import("next/server");
    const route = await import("@/app/api/learn/ask/upload/route");

    const uploaded = await route.POST(
      new NextRequest("http://localhost/api/learn/ask/upload", {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: new Uint8Array(PNG_1X1),
      }),
    );
    const data = await uploaded.json();

    expect(uploaded.status).toBe(201);
    expect(data.attachment).toMatchObject({ mimeType: "image/webp" });
    const attachments = await import("@/lib/explain/attachments");
    const stored = attachments.getExplainAttachment(data.attachment.id)!;
    expect(fs.existsSync(stored.filePath)).toBe(true);

    const read = await route.GET(
      new NextRequest(
        `http://localhost/api/learn/ask/upload?id=${data.attachment.id}`,
      ),
    );
    expect(read.status).toBe(200);
    expect(read.headers.get("content-type")).toBe("image/webp");

    const other = await seedStudent("002");
    await mockStudentSession(other.id);
    const denied = await route.GET(
      new NextRequest(
        `http://localhost/api/learn/ask/upload?id=${data.attachment.id}`,
      ),
    );
    expect(denied.status).toBe(404);

    await mockTeacherSession();
    const orphanRead = await route.GET(
      new NextRequest(
        `http://localhost/api/learn/ask/upload?id=${data.attachment.id}`,
      ),
    );
    expect(orphanRead.status).toBe(404);

    const studio = await import("@/lib/explain/studio-store");
    studio.createStudioSession({
      studentId: owner.id,
      question: "图片题",
      attachmentId: data.attachment.id,
    });
    const teacherRead = await route.GET(
      new NextRequest(
        `http://localhost/api/learn/ask/upload?id=${data.attachment.id}`,
      ),
    );
    expect(teacherRead.status).toBe(200);
    expect(teacherRead.headers.get("content-type")).toBe("image/webp");
  });

  it("rejects unsupported, corrupted, forged, and oversized raw image streams", async () => {
    const student = await seedStudent();
    await mockStudentSession(student.id);
    const { NextRequest } = await import("next/server");
    const route = await import("@/app/api/learn/ask/upload/route");

    for (const input of [
      { type: "text/plain", body: "hello" },
      { type: "image/png", body: "not an image" },
      { type: "image/jpeg", body: new Uint8Array(PNG_1X1) },
      { type: "image/png", body: new Uint8Array(8 * 1024 * 1024 + 1) },
    ]) {
      const response = await route.POST(
        new NextRequest("http://localhost/api/learn/ask/upload", {
          method: "POST",
          headers: { "Content-Type": input.type },
          body: input.body,
        }),
      );
      expect(response.status).toBe(400);
    }

    const oversizedByHeader = await route.POST(
      new NextRequest("http://localhost/api/learn/ask/upload", {
        method: "POST",
        headers: { "Content-Length": String(10 * 1024 * 1024) },
        body: "not parsed",
      }),
    );
    expect(oversizedByHeader.status).toBe(400);
  });

  it("deletes expired database rows and files", async () => {
    const student = await seedStudent();
    const attachments = await import("@/lib/explain/attachments");
    const saved = await attachments.saveExplainAttachment({
      studentId: student.id,
      mimeType: "image/png",
      bytes: PNG_1X1,
      now: 1000,
    });
    const studio = await import("@/lib/explain/studio-store");
    const session = studio.createStudioSession({
      studentId: student.id,
      question: "图片题",
      attachmentId: saved.id,
    });

    expect(
      attachments.cleanupExpiredAttachments(
        1000 + 30 * 24 * 60 * 60 * 1000 - 1,
      ),
    ).toBe(0);
    expect(
      attachments.cleanupExpiredAttachments(
        1000 + 30 * 24 * 60 * 60 * 1000 + 1,
      ),
    ).toBe(1);
    expect(attachments.getExplainAttachment(saved.id)).toBeNull();
    expect(fs.existsSync(saved.filePath)).toBe(false);
    expect(studio.getStudioSession(session.id)?.attachmentId).toBeNull();
  });
});
