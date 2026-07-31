import { describe, expect, it } from 'vitest';
import { knowledgePointSchema } from '@/lib/kp/schema';
import twoStackQueue from '../../content/knowledge-points/two-stack-queue.json';

describe('knowledgePointSchema', () => {
  it('validates the published two-stack-queue knowledge point', () => {
    const result = knowledgePointSchema.safeParse(twoStackQueue);
    expect(result.success).toBe(true);
  });

  it('rejects a non-kebab-case id', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      id: 'Two_Stack_Queue',
    });
    expect(result.success).toBe(false);
  });

  it('rejects an exercise with zero test cases', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      exercise: { ...twoStackQueue.exercise, testCases: [] },
    });
    expect(result.success).toBe(false);
  });

  it('rejects a concept-check question of type short_answer (deterministic grading only)', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      conceptCheck: [
        { id: 'q1', type: 'short_answer', question: 'explain?' },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rejects a language other than python', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      exercise: { ...twoStackQueue.exercise, language: 'cpp' },
    });
    expect(result.success).toBe(false);
  });
});
