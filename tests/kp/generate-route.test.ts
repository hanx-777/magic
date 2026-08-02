import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';
import type { KnowledgePoint } from '@/lib/kp/types';

/**
 * P2's id-collision check: before this, /api/kp/generate would hand back
 * whatever id the model (or slugify(topic)) proposed with no existence
 * check, and the old publish route silently upserted — so regenerating the
 * same topic, or two different topics translating to the same slug, would
 * quietly overwrite an unrelated existing knowledge point with no warning.
 * Now /api/kp/publish does a real INSERT for new content, so an unresolved
 * collision would instead surface as a 409 mid-edit; this pins that
 * generate resolves it to a free id up front and says so in the response.
 */

const callLLM = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: vi.fn(async () => ({ model: {}, modelString: 'stub:stub' })),
}));

let tmpDir: string;

function makeKp(id: string, overrides: Partial<KnowledgePoint> = {}): KnowledgePoint {
  return {
    schemaVersion: 1,
    id,
    title: `标题 ${id}`,
    module: '栈与队列',
    difficulty: 2,
    prerequisites: [],
    status: 'draft',
    studentLecture: { scenes: [] },
    teacherLecture: { scenes: [] },
    explanation: [{ kind: 'prose', id: 'b1', markdown: '正文' }],
    conceptCheck: [],
    exercise: {
      type: 'code',
      language: 'python',
      description: '描述',
      starterCode: 'pass',
      testCases: [{ id: 'c1', input: '1', expected: '1' }],
      hints: [],
      solution: 'pass',
    },
    teacherNotes: { misconceptions: [], suggestions: [] },
    ...overrides,
  } as KnowledgePoint;
}

beforeEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-kp-generate-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
  process.env.MAGIC_CONTENT_DIR = path.join(tmpDir, 'content');
  fs.mkdirSync(process.env.MAGIC_CONTENT_DIR);
  callLLM.mockReset();
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
  vi.restoreAllMocks();
});

async function teacherGenerate(body: unknown) {
  const { NextRequest } = await import('next/server');
  const req = new NextRequest('http://localhost/api/kp/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const server = await import('@/lib/auth/server');
  vi.spyOn(server, 'requireRole').mockResolvedValue({
    sub: 'teacher',
    role: 'teacher',
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
  const route = await import('@/app/api/kp/generate/route');
  return route.POST(req);
}

describe('/api/kp/generate id collision', () => {
  it('keeps the model-proposed id when it is free', async () => {
    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp('fresh-topic')) });

    const res = await teacherGenerate({ topic: '一个全新的话题' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.knowledgePoint.id).toBe('fresh-topic');
    expect(data.idRenamed).toBe(false);
  });

  it('disambiguates when the model-proposed id already exists', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('stack-queue'), 'published');

    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp('stack-queue')) });

    const res = await teacherGenerate({ topic: '两个栈实现队列' });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.idRenamed).toBe(true);
    expect(data.baseId).toBe('stack-queue');
    expect(data.knowledgePoint.id).toBe('stack-queue-2');
  });

  it('keeps disambiguating past the second collision', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('stack-queue'), 'published');
    await store.createKnowledgePoint(makeKp('stack-queue-2'), 'draft');

    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp('stack-queue')) });

    const res = await teacherGenerate({ topic: '两个栈实现队列' });
    const data = await res.json();
    expect(data.knowledgePoint.id).toBe('stack-queue-3');
  });

  it('treats an archived id as still taken', async () => {
    // archiveKnowledgePoint is a soft delete — the id must stay reserved so a
    // regenerate doesn't collide with (and can't resurrect) archived content.
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('old-topic'), 'published');
    await store.archiveKnowledgePoint('old-topic');

    callLLM.mockResolvedValue({ text: JSON.stringify(makeKp('old-topic')) });

    const res = await teacherGenerate({ topic: '旧话题' });
    const data = await res.json();
    expect(data.idRenamed).toBe(true);
    expect(data.knowledgePoint.id).toBe('old-topic-2');
  });
});
