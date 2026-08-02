import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

/**
 * GET (poll) and DELETE (cancel) of the task-ified /api/kp/generate (P3).
 * The happy create->poll->succeed path is covered by
 * tests/kp/generate-route.test.ts; these cover the edges around a task id
 * that never resolves and cancelling before/after it's meaningful.
 */

const callLLM = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/llm', () => ({ callLLM }));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: vi.fn(async () => ({ model: {}, modelString: 'stub:stub' })),
}));

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-kp-generate-task-'));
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

async function mockTeacherSession() {
  const server = await import('@/lib/auth/server');
  vi.spyOn(server, 'requireRole').mockResolvedValue({
    sub: 'teacher',
    role: 'teacher',
    iat: 0,
    exp: Number.MAX_SAFE_INTEGER,
  });
}

describe('/api/kp/generate GET (poll)', () => {
  it('400s without a taskId', async () => {
    await mockTeacherSession();
    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.GET(new NextRequest('http://localhost/api/kp/generate'));
    expect(res.status).toBe(400);
  });

  it('404s for a taskId that was never created', async () => {
    await mockTeacherSession();
    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.GET(new NextRequest('http://localhost/api/kp/generate?taskId=nope'));
    expect(res.status).toBe(404);
  });

  it('rejects a non-teacher session', async () => {
    const server = await import('@/lib/auth/server');
    vi.spyOn(server, 'requireRole').mockResolvedValue(null);
    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.GET(new NextRequest('http://localhost/api/kp/generate?taskId=x'));
    expect(res.status).toBe(403);
  });
});

describe('/api/kp/generate DELETE (cancel)', () => {
  it('cancels a pending task', async () => {
    await mockTeacherSession();
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });

    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.DELETE(new NextRequest(`http://localhost/api/kp/generate?taskId=${task.id}`, { method: 'DELETE' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.cancelled).toBe(true);
    expect(store.getGenerationTask(task.id)?.status).toBe('cancelled');
  });

  it('reports cancelled:false for a task that already finished', async () => {
    await mockTeacherSession();
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });
    store.failGenerationTask(task.id, 'already done');

    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.DELETE(new NextRequest(`http://localhost/api/kp/generate?taskId=${task.id}`, { method: 'DELETE' }));
    const data = await res.json();
    expect(data.cancelled).toBe(false);
    expect(store.getGenerationTask(task.id)?.status).toBe('failed');
  });

  it('400s without a taskId', async () => {
    await mockTeacherSession();
    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.DELETE(new NextRequest('http://localhost/api/kp/generate', { method: 'DELETE' }));
    expect(res.status).toBe(400);
  });

  it('rejects a non-teacher session', async () => {
    const server = await import('@/lib/auth/server');
    vi.spyOn(server, 'requireRole').mockResolvedValue(null);
    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/kp/generate/route');
    const res = await route.DELETE(
      new NextRequest('http://localhost/api/kp/generate?taskId=x', { method: 'DELETE' }),
    );
    expect(res.status).toBe(403);
  });
});
