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

  const slideScene = {
    id: 'scene-1',
    stageId: 'kp-1',
    title: '标题页',
    order: 0,
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        id: 'slide-1',
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: { backgroundColor: '#fff', themeColors: ['#000'], fontColor: '#000', fontName: 'sans' },
        elements: [],
      },
    },
    actions: [{ id: 'a1', type: 'speech', text: '讲解文字' }],
  };

  // Regression test for a real bug: @openmaic/dsl's validateScene only
  // structurally validates 'slide'/'quiz' scenes (its own SceneContent
  // deliberately excludes 'interactive' — app-specific kinds "validate their
  // own scenes"). An earlier version of lectureSceneSchema delegated every
  // scene unconditionally to validateScene, which made it reject every
  // interactive scene as an "unknown scene type" — silently dropping every
  // generated Ultra Interaction widget from a real /api/kp/generate run.
  const interactiveScene = {
    id: 'scene-2',
    stageId: 'kp-1',
    title: '互动组件',
    order: 1,
    type: 'interactive',
    content: {
      type: 'interactive',
      html: '<!DOCTYPE html><html><body>widget</body></html>',
      widgetType: 'simulation',
    },
    actions: [{ id: 'a1', type: 'widget_highlight', target: '#box' }],
  };

  it('accepts a knowledge point whose studentLecture contains a slide scene', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      studentLecture: { scenes: [slideScene] },
    });
    expect(result.success).toBe(true);
  });

  it('accepts a knowledge point whose studentLecture contains an interactive (Ultra Interaction) scene', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      studentLecture: { scenes: [slideScene, interactiveScene] },
    });
    expect(result.success).toBe(true);
  });

  it('rejects an interactive scene missing widget html', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      studentLecture: {
        scenes: [{ ...interactiveScene, content: { type: 'interactive', widgetType: 'simulation' } }],
      },
    });
    expect(result.success).toBe(false);
  });

  it('rejects an interactive scene with an unknown widgetType', () => {
    const result = knowledgePointSchema.safeParse({
      ...twoStackQueue,
      studentLecture: {
        scenes: [{ ...interactiveScene, content: { ...interactiveScene.content, widgetType: 'not-a-real-type' } }],
      },
    });
    expect(result.success).toBe(false);
  });

  it('defaults studentLecture/teacherLecture to an empty deck for legacy content that predates them', () => {
    const { studentLecture: _s, teacherLecture: _t, ...legacy } = twoStackQueue as Record<string, unknown> & {
      studentLecture?: unknown;
      teacherLecture?: unknown;
    };
    const result = knowledgePointSchema.safeParse(legacy);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.studentLecture).toEqual({ scenes: [] });
      expect(result.data.teacherLecture).toEqual({ scenes: [] });
    }
  });
});
