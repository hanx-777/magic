import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { normalizeTopic, validateTopic } from '@/lib/topics/normalize';

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'magic-topics-'));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, 'test.db');
});

afterEach(async () => {
  const { closeDb } = await import('@/lib/db');
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
});

async function seedStudents() {
  const students = await import('@/lib/students/store');
  students.upsertRoster([
    { studentNo: '001', displayName: '张三' },
    { studentNo: '002', displayName: '李四' },
  ]);
  return {
    a: students.findStudentByNumber('001')!,
    b: students.findStudentByNumber('002')!,
  };
}

describe('normalizeTopic', () => {
  it('collapses the ways students write the same topic', () => {
    const forms = ['二叉树遍历', '二叉树 遍历', '二叉树，遍历', ' 二叉树、遍历 '];
    const keys = new Set(forms.map(normalizeTopic));
    expect(keys.size).toBe(1);
  });

  it('folds full-width onto ASCII and lowercases', () => {
    expect(normalizeTopic('ＢＦＳ')).toBe(normalizeTopic('bfs'));
    expect(normalizeTopic('DFS')).toBe(normalizeTopic('dfs'));
  });

  it('rejects a topic that is only punctuation', () => {
    // Would normalize to '' and collide with every other such submission on
    // the UNIQUE key.
    expect(validateTopic('！！！')).not.toBeNull();
    expect(validateTopic('二叉树遍历')).toBeNull();
  });
});

describe('topic request queue', () => {
  it('collapses differently-written topics into one row with two votes', async () => {
    const { a, b } = await seedStudents();
    const store = await import('@/lib/topics/store');

    const first = store.submitTopicRequest(a.id, '二叉树 遍历');
    const second = store.submitTopicRequest(b.id, '二叉树遍历');

    // Same row — the teacher must see demand, not two near-identical rows.
    expect(second.id).toBe(first.id);
    expect(second.voteCount).toBe(2);
    expect(store.listTopicRequests()).toHaveLength(1);
  });

  it('counts one vote per student no matter how many times they submit', async () => {
    const { a } = await seedStudents();
    const store = await import('@/lib/topics/store');

    store.submitTopicRequest(a.id, '快速排序');
    store.submitTopicRequest(a.id, '快速排序');
    const again = store.submitTopicRequest(a.id, '快速 排序');

    expect(again.voteCount).toBe(1);
  });

  it('merging moves votes and never double-counts a student who voted for both', async () => {
    const { a, b } = await seedStudents();
    const store = await import('@/lib/topics/store');

    const target = store.submitTopicRequest(a.id, '二叉树遍历');
    const source = store.submitTopicRequest(a.id, '树的遍历'); // same student, both rows
    store.submitTopicRequest(b.id, '树的遍历');
    expect(source.id).not.toBe(target.id);

    store.mergeTopicRequest(source.id, target.id);

    // a voted for both; the merged total must be 2 (a + b), not 3.
    expect(store.getTopicRequest(target.id)!.voteCount).toBe(2);
    expect(store.getTopicRequest(source.id)!.status).toBe('merged');
    expect(store.listTopicRequests().map((r) => r.id)).toEqual([target.id]);
  });

  it('rejects a second transition from the same state (optimistic lock)', async () => {
    const { a } = await seedStudents();
    const store = await import('@/lib/topics/store');
    const req = store.submitTopicRequest(a.id, '并查集');

    store.transitionTopicRequest(req.id, 'generating', ['open', 'planned']);
    // Two teachers clicking 生成并发布 must not both start a 5-minute run.
    expect(() =>
      store.transitionTopicRequest(req.id, 'generating', ['open', 'planned']),
    ).toThrow(store.TopicRequestConflictError);
  });

  it('resolves to published with the knowledge point id', async () => {
    const { a } = await seedStudents();
    const store = await import('@/lib/topics/store');
    const req = store.submitTopicRequest(a.id, '并查集');

    store.transitionTopicRequest(req.id, 'generating', ['open', 'planned']);
    const done = store.transitionTopicRequest(req.id, 'published', ['generating'], {
      kpId: 'union-find',
    });

    expect(done).toMatchObject({ status: 'published', kpId: 'union-find' });
    expect(store.listStudentTopicRequests(a.id)[0]).toMatchObject({ kpId: 'union-find' });
  });

  it('suggests an existing topic so a duplicate is never created', async () => {
    const { a } = await seedStudents();
    const store = await import('@/lib/topics/store');
    store.submitTopicRequest(a.id, '二叉树遍历');

    const hits = store.suggestTopics('二叉树');
    expect(hits).toHaveLength(1);
    expect(hits[0].topic).toBe('二叉树遍历');
  });

  it('rejects an over-long topic at the schema level', async () => {
    const { a } = await seedStudents();
    const store = await import('@/lib/topics/store');
    // The CHECK constraint is deliberately duplicated with the route's
    // validation so the cap is a table-level fact.
    expect(() => store.submitTopicRequest(a.id, 'x'.repeat(61))).toThrow();
  });
});
