import { z } from 'zod';
import { validateScene } from '@openmaic/dsl';
import type { LectureScene } from '@/lib/lecture/playback-engine';

/** Mirrors packages/@openmaic/dsl QuizOption/QuizQuestion, narrowed to the
 * deterministically-gradable question types (see lib/quiz/grading.ts). */
const quizOptionSchema = z.object({
  label: z.string(),
  value: z.string(),
});

const conceptCheckQuestionSchema = z.object({
  id: z.string(),
  type: z.enum(['single', 'multiple']),
  question: z.string(),
  options: z.array(quizOptionSchema).optional(),
  answer: z.array(z.string()).optional(),
  analysis: z.string().optional(),
  commentPrompt: z.string().optional(),
  hasAnswer: z.boolean().optional(),
  points: z.number().optional(),
});

const diagramNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  details: z.string().optional(),
  type: z.enum(['default', 'decision', 'start', 'end']).optional(),
});

const diagramEdgeSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
});

const diagramConfigSchema = z.object({
  type: z.literal('diagram'),
  diagramType: z.enum(['flowchart', 'mindmap', 'hierarchy', 'system']),
  description: z.string(),
  nodes: z.array(diagramNodeSchema),
  edges: z.array(diagramEdgeSchema),
  revealOrder: z.array(z.string()).optional(),
});

const codeTestCaseSchema = z.object({
  id: z.string(),
  input: z.string(),
  expected: z.string(),
  description: z.string().optional(),
  isHidden: z.boolean().optional(),
});

const codeConfigSchema = z.object({
  type: z.literal('code'),
  language: z.literal('python'),
  description: z.string(),
  starterCode: z.string(),
  testCases: z.array(codeTestCaseSchema).min(1),
  hints: z.array(z.string()),
  solution: z.string(),
});

const explanationBlockSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prose'), id: z.string(), markdown: z.string() }),
  z.object({ kind: z.literal('example'), id: z.string(), title: z.string(), markdown: z.string() }),
  z.object({
    kind: z.literal('callout'),
    id: z.string(),
    tone: z.enum(['tip', 'warning', 'misconception']),
    markdown: z.string(),
  }),
]);

/**
 * Structural validation only (id/stageId/title/order, content.type <->
 * content.canvas binding, per-action required fields) — delegates to
 * @openmaic/dsl's own zero-dependency validator rather than re-deriving a
 * parallel zod schema for the whole Scene/Action/Slide/PPTElement universe.
 * Deep PPTElement field shapes (e.g. a shape's `viewBox`) are not re-checked
 * here; @openmaic/renderer's SlideCanvas will simply skip an element it
 * can't render (see SlideElement.tsx's `default: return null`).
 */
const lectureSceneSchema = z.custom<LectureScene>(
  (val) => validateScene(val).valid,
  { message: 'invalid lecture scene — see @openmaic/dsl validateScene for the structural contract' },
);

const lectureDeckSchema = z.object({
  scenes: z.array(lectureSceneSchema),
});

const teacherNotesSchema = z.object({
  misconceptions: z.array(
    z.object({ statement: z.string(), whyWrong: z.string(), correction: z.string() }),
  ),
  suggestions: z.array(z.string()),
});

export const knowledgePointSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'id must be a kebab-case slug'),
  title: z.string().min(1),
  module: z.string().min(1),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  prerequisites: z.array(z.string()),
  status: z.enum(['draft', 'published']),
  // Backward-compatible: existing hand-authored content predates these
  // fields and still validates, falling back to `explanation` at render time.
  studentLecture: lectureDeckSchema.default({ scenes: [] }),
  teacherLecture: lectureDeckSchema.default({ scenes: [] }),
  explanation: z.array(explanationBlockSchema).min(1),
  visual: diagramConfigSchema.optional(),
  conceptCheck: z.array(conceptCheckQuestionSchema),
  exercise: codeConfigSchema,
  teacherNotes: teacherNotesSchema,
});

export type KnowledgePointInput = z.input<typeof knowledgePointSchema>;
