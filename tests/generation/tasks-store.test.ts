import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';
import type { KnowledgePoint } from '@/lib/kp/types';

let tmpDir: string;

function makeKp(id: string): KnowledgePoint {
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
  } as KnowledgePoint;
}

beforeEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-gen-tasks-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

describe('generation tasks store', () => {
  it('creates a pending task at the kp-author stage', async () => {
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: '两个栈实现队列' });
    expect(task).toMatchObject({ status: 'pending', stage: 'kp-author', topic: '两个栈实现队列' });
    expect(store.getGenerationTask(task.id)).toMatchObject({ status: 'pending' });
  });

  it('advances stage/status through markRunning, savePartialResult, and completeGenerationTask', async () => {
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });

    store.markRunning(task.id, 'kp-author');
    expect(store.getGenerationTask(task.id)).toMatchObject({ status: 'running', stage: 'kp-author' });

    const kp = makeKp('t');
    store.savePartialResult(task.id, kp);
    expect(store.getGenerationTask(task.id)?.partialResult).toMatchObject({ id: 't' });

    store.markRunning(task.id, 'lecture-decks');
    expect(store.getGenerationTask(task.id)).toMatchObject({ status: 'running', stage: 'lecture-decks' });

    store.completeGenerationTask(task.id, { knowledgePoint: kp, idRenamed: false, baseId: 't' });
    const done = store.getGenerationTask(task.id);
    expect(done).toMatchObject({ status: 'succeeded', stage: 'done' });
    expect(done?.result?.knowledgePoint.id).toBe('t');
  });

  it('failGenerationTask records the error and status', async () => {
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });
    store.failGenerationTask(task.id, 'boom');
    expect(store.getGenerationTask(task.id)).toMatchObject({ status: 'failed', error: 'boom' });
  });

  it('requestCancel only takes effect on a non-terminal task', async () => {
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });

    expect(store.requestCancel(task.id)).toBe(true);
    expect(store.getGenerationTask(task.id)?.status).toBe('cancelled');
    expect(store.isCancelled(task.id)).toBe(true);

    // Already cancelled — a second cancel is a no-op, not a re-cancel.
    expect(store.requestCancel(task.id)).toBe(false);
  });

  it('a completion/failure after cancel does not resurrect the task', async () => {
    // The teacher asked to stop; a result that arrives a beat later (the
    // in-flight call had already returned before the AbortSignal reached it)
    // must not silently un-cancel the task.
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });
    store.requestCancel(task.id);

    store.completeGenerationTask(task.id, {
      knowledgePoint: makeKp('t'),
      idRenamed: false,
      baseId: 't',
    });
    expect(store.getGenerationTask(task.id)?.status).toBe('cancelled');

    store.failGenerationTask(task.id, 'late error');
    expect(store.getGenerationTask(task.id)?.status).toBe('cancelled');
  });

  it('requestCancel on an already-succeeded task is a no-op', async () => {
    const store = await import('@/lib/generation/tasks-store');
    const task = store.createGenerationTask({ topic: 't' });
    store.completeGenerationTask(task.id, {
      knowledgePoint: makeKp('t'),
      idRenamed: false,
      baseId: 't',
    });

    expect(store.requestCancel(task.id)).toBe(false);
    expect(store.getGenerationTask(task.id)?.status).toBe('succeeded');
  });
});

describe('isGenerationTaskStale', () => {
  it('is not stale immediately after being touched', async () => {
    const store = await import('@/lib/generation/tasks-store');
    expect(store.isGenerationTaskStale({ status: 'running', updatedAt: Date.now() })).toBe(false);
    expect(store.isGenerationTaskStale({ status: 'pending', updatedAt: Date.now() })).toBe(false);
  });

  it('is stale once a pending/running task has not moved past the threshold', async () => {
    const store = await import('@/lib/generation/tasks-store');
    const longAgo = Date.now() - store.GENERATION_STALE_MS - 1000;
    expect(store.isGenerationTaskStale({ status: 'running', updatedAt: longAgo })).toBe(true);
    expect(store.isGenerationTaskStale({ status: 'pending', updatedAt: longAgo })).toBe(true);
  });

  it('a terminal task is never stale, no matter how old', async () => {
    // A process restart orphans pending/running rows — a task that already
    // reached a real conclusion isn't "stuck", it's just old.
    const store = await import('@/lib/generation/tasks-store');
    const longAgo = Date.now() - store.GENERATION_STALE_MS * 10;
    expect(store.isGenerationTaskStale({ status: 'succeeded', updatedAt: longAgo })).toBe(false);
    expect(store.isGenerationTaskStale({ status: 'failed', updatedAt: longAgo })).toBe(false);
    expect(store.isGenerationTaskStale({ status: 'cancelled', updatedAt: longAgo })).toBe(false);
  });
});
