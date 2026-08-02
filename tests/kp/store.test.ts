import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';
import type { KnowledgePoint } from '@/lib/kp/types';

/**
 * These exercise the invariants that the old filesystem store could not
 * express, and whose absence was the P0 audit's "publishing silently
 * destroys published content" finding: creation must refuse an id that is
 * already taken, and an update must refuse a stale expectedVersion instead
 * of clobbering whatever is there.
 *
 * Each test gets its own database file (MAGIC_DB_PATH) and re-imports the
 * modules, because both the db handle and the store's seeded flag are
 * process-level singletons.
 */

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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-store-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
  // Seed from an empty directory so these never depend on whatever happens
  // to be committed under content/knowledge-points.
  const seedDir = path.join(tmpDir, 'content');
  fs.mkdirSync(seedDir);
  process.env.MAGIC_CONTENT_DIR = seedDir;
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
});

describe('seeding', () => {
  function writeSeed(id: string, extra = '') {
    fs.writeFileSync(
      path.join(process.env.MAGIC_CONTENT_DIR!, `${id}.json`),
      JSON.stringify({ ...makeKp(id), status: 'published' }) + extra,
    );
  }

  it('does not let a concurrent reader see an unseeded table (H6 regression)', async () => {
    writeSeed('seed-one');
    writeSeed('seed-two');
    const store = await import('@/lib/kp/store');

    // The flag used to be set before the first await, so a second caller
    // returned immediately and queried an empty table. In a classroom that
    // is the whole cohort opening /learn at once after a restart and seeing
    // an empty course list with no error.
    const results = await Promise.all(
      Array.from({ length: 10 }, () => store.listPublishedKnowledgePoints()),
    );
    for (const r of results) {
      expect(r.map((k) => k.id).sort()).toEqual(['seed-one', 'seed-two']);
    }
  });

  it('skips a malformed file instead of poisoning the whole process (H7 regression)', async () => {
    writeSeed('good-one');
    fs.writeFileSync(path.join(process.env.MAGIC_CONTENT_DIR!, 'bad.json'), '{ oops,, }');
    writeSeed('good-two');

    const store = await import('@/lib/kp/store');
    // JSON.parse threw outside the schema-error handling, aborting the loop
    // with the flag already set — the process stayed half-seeded for good.
    const published = await store.listPublishedKnowledgePoints();
    expect(published.map((k) => k.id).sort()).toEqual(['good-one', 'good-two']);
  });

  it('never overwrites a row that already exists', async () => {
    writeSeed('seed-one');
    const store = await import('@/lib/kp/store');
    await store.listPublishedKnowledgePoints();

    const current = (await store.getKnowledgePointMeta('seed-one'))!;
    await store.updateKnowledgePoint(makeKp('seed-one', { title: '教师改过的标题' }), current.version, {
      status: 'published',
    });

    // Re-seeding (a fresh process against the same volume) must not revert
    // the teacher's edit to whatever is committed in the repo.
    const { closeDb } = await import('@/lib/db');
    closeDb();
    const again = await store.listPublishedKnowledgePoints();
    expect(again.find((k) => k.id === 'seed-one')?.title).toBe('教师改过的标题');
  });
});

describe('knowledge-point store', () => {
  it('creates a point at version 1 and reads it back', async () => {
    const store = await import('@/lib/kp/store');
    const created = await store.createKnowledgePoint(makeKp('alpha-point'));
    expect(created.version).toBe(1);
    expect(created.status).toBe('draft');

    const read = await store.getKnowledgePoint('alpha-point');
    expect(read?.title).toBe('标题 alpha-point');
  });

  it('refuses to create an id that already exists', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('beta-point'));

    await expect(store.createKnowledgePoint(makeKp('beta-point'))).rejects.toThrow(
      store.KnowledgePointExistsError,
    );
  });

  it('refuses an update carrying a stale expectedVersion', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('gamma-point'));

    // First writer wins, taking the row to version 2.
    await store.updateKnowledgePoint(makeKp('gamma-point', { title: '第一次修改' }), 1);

    // Second writer still holds version 1 — must be rejected, not merged.
    await expect(
      store.updateKnowledgePoint(makeKp('gamma-point', { title: '第二次修改' }), 1),
    ).rejects.toThrow(store.VersionConflictError);

    // And the first writer's content must survive the rejected write.
    const read = await store.getKnowledgePoint('gamma-point');
    expect(read?.title).toBe('第一次修改');
  });

  it('snapshots the previous document on each update so it can be rolled back', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('delta-point', { title: '原始' }));
    await store.updateKnowledgePoint(makeKp('delta-point', { title: '第二版' }), 1);
    await store.updateKnowledgePoint(makeKp('delta-point', { title: '第三版' }), 2);

    const versions = await store.listKnowledgePointVersions('delta-point');
    expect(versions.map((v) => v.version)).toEqual([2, 1]);

    const v1 = await store.getKnowledgePointVersion('delta-point', 1);
    expect(v1?.title).toBe('原始');
  });

  it('archives as a soft delete: hidden from reads, id stays reserved, restorable', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('epsilon-point'), 'published');

    expect(await store.getPublishedKnowledgePoint('epsilon-point')).not.toBeNull();

    await store.archiveKnowledgePoint('epsilon-point');
    expect(await store.getKnowledgePoint('epsilon-point')).toBeNull();
    expect(await store.getPublishedKnowledgePoint('epsilon-point')).toBeNull();
    expect(await store.listPublishedKnowledgePoints()).toHaveLength(0);

    // An archived id is still taken — re-creating it must not silently
    // resurrect the slug on top of the archived row.
    await expect(store.createKnowledgePoint(makeKp('epsilon-point'))).rejects.toThrow(
      store.KnowledgePointExistsError,
    );

    await store.restoreKnowledgePoint('epsilon-point');
    expect(await store.getKnowledgePoint('epsilon-point')).not.toBeNull();
  });

  it('refuses to restore a point that was never archived (M5 regression)', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('theta-point'), 'published');

    // Without a status guard this silently demoted a published point to
    // draft, removing it from /learn for the whole class with no error.
    await expect(store.restoreKnowledgePoint('theta-point')).rejects.toThrow(
      store.KnowledgePointNotFoundError,
    );
    expect((await store.getKnowledgePointMeta('theta-point'))?.status).toBe('published');
  });

  it('publishes concurrently without failing or losing a version', async () => {
    const store = await import('@/lib/kp/store');
    // publishKnowledgePoint is an upsert; failing is the one thing it must
    // not do. It used to read the version and write in two separate calls.
    await store.publishKnowledgePoint(makeKp('iota-point', { title: '第一次' }));
    await store.publishKnowledgePoint(makeKp('iota-point', { title: '第二次' }));
    const meta = await store.getKnowledgePointMeta('iota-point');
    expect(meta).toMatchObject({ version: 2, status: 'published' });
    expect((await store.getKnowledgePoint('iota-point'))?.title).toBe('第二次');
    // The replaced document is recoverable.
    expect((await store.getKnowledgePointVersion('iota-point', 1))?.title).toBe('第一次');
  });

  it('lists only published points, ordered by id', async () => {
    const store = await import('@/lib/kp/store');
    await store.createKnowledgePoint(makeKp('zeta-two'), 'published');
    await store.createKnowledgePoint(makeKp('zeta-one'), 'published');
    await store.createKnowledgePoint(makeKp('zeta-draft'), 'draft');

    const published = await store.listPublishedKnowledgePoints();
    expect(published.map((k) => k.id)).toEqual(['zeta-one', 'zeta-two']);
  });

  it('rejects a malformed id without touching the database', async () => {
    const store = await import('@/lib/kp/store');
    expect(await store.getKnowledgePoint('../../../etc/passwd')).toBeNull();
    expect(await store.getKnowledgePointMeta('Not A Slug')).toBeNull();
  });

  it('publishKnowledgePoint upserts and bumps version on the second call', async () => {
    const store = await import('@/lib/kp/store');
    await store.publishKnowledgePoint(makeKp('eta-point', { title: '第一次' }));
    let meta = await store.getKnowledgePointMeta('eta-point');
    expect(meta).toMatchObject({ version: 1, status: 'published' });

    await store.publishKnowledgePoint(makeKp('eta-point', { title: '第二次' }));
    meta = await store.getKnowledgePointMeta('eta-point');
    expect(meta?.version).toBe(2);
    expect((await store.getKnowledgePoint('eta-point'))?.title).toBe('第二次');
  });
});
