import type { KnowledgePoint } from '@/lib/kp/types';

/** Minimal schema-valid knowledge point, for tests that need one to exist. */
export function makeKp(id: string, overrides: Partial<KnowledgePoint> = {}): KnowledgePoint {
  return {
    schemaVersion: 1,
    id,
    title: `标题 ${id}`,
    module: '测试模块',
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
