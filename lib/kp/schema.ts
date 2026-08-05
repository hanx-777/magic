import { z } from "zod";
import { validateScene } from "@openmaic/dsl";
import type { LectureScene } from "@/lib/lecture/playback-engine";

const WIDGET_TYPES = [
  "diagram",
  "code",
  "simulation",
  "game",
  "visualization3d",
  "procedural-skill",
];

/** A knowledge-point id, in the shape it takes on disk: content/knowledge-points/<id>.json. */
export const KP_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * `@openmaic/dsl`'s `validateScene` structurally validates 'slide'/'quiz'
 * scenes only — by design, its own doc comment says app-specific content
 * kinds ('interactive'/'pbl') "stay in the consuming app" and "validate
 * their own scenes". Delegating an 'interactive' scene to it unconditionally
 * (as an earlier version of this file did) makes `validateScene` reject it
 * outright as an "unknown scene type", silently dropping every generated
 * Ultra Interaction scene. Branch on `type` and only fall back to the
 * shared validator for the two kinds it actually owns.
 */
function isValidLectureScene(val: unknown): val is LectureScene {
  if (!isObject(val)) return false;
  if (typeof val.id !== "string" || !val.id) return false;
  if (typeof val.stageId !== "string" || !val.stageId) return false;
  if (typeof val.title !== "string" || !val.title) return false;
  if (typeof val.order !== "number") return false;
  if (val.actions !== undefined && !Array.isArray(val.actions)) return false;

  if (val.type === "slide" || val.type === "quiz") {
    return validateScene(val).valid;
  }
  if (val.type === "interactive") {
    const content = val.content;
    if (!isObject(content) || content.type !== "interactive") return false;
    if (typeof content.html !== "string" || content.html.length === 0)
      return false;
    if (
      typeof content.widgetType !== "string" ||
      !WIDGET_TYPES.includes(content.widgetType)
    )
      return false;
    return true;
  }
  return false;
}

/** Mirrors packages/@openmaic/dsl QuizOption/QuizQuestion, narrowed to the
 * deterministically-gradable question types (see lib/quiz/grading.ts). */
const quizOptionSchema = z.object({
  label: z.string(),
  value: z.string(),
});

const assessmentTagSchema = z.object({
  conceptId: z
    .string()
    .regex(KP_ID_PATTERN, "conceptId must be a kebab-case slug"),
  weight: z.number(),
  evidenceType: z.enum([
    "recall",
    "comprehension",
    "application",
    "analysis",
    "debugging",
  ]),
  expectedDifficulty: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
});

const conceptCheckQuestionSchema = z.object({
  id: z.string(),
  type: z.enum(["single", "multiple"]),
  question: z.string(),
  options: z.array(quizOptionSchema).optional(),
  answer: z.array(z.string()).optional(),
  analysis: z.string().optional(),
  commentPrompt: z.string().optional(),
  hasAnswer: z.boolean().optional(),
  points: z.number().optional(),
  assessmentTags: z.array(assessmentTagSchema).optional(),
});

const diagramNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  details: z.string().optional(),
  type: z.enum(["default", "decision", "start", "end"]).optional(),
});

const diagramEdgeSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
});

const diagramConfigSchema = z.object({
  type: z.literal("diagram"),
  diagramType: z.enum(["flowchart", "mindmap", "hierarchy", "system"]),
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
  type: z.literal("code"),
  language: z.literal("python"),
  description: z.string(),
  starterCode: z.string(),
  testCases: z.array(codeTestCaseSchema).min(1),
  hints: z.array(z.string()),
  solution: z.string(),
  assessmentTags: z.array(assessmentTagSchema).optional(),
});

const explanationBlockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("prose"), id: z.string(), markdown: z.string() }),
  z.object({
    kind: z.literal("example"),
    id: z.string(),
    title: z.string(),
    markdown: z.string(),
  }),
  z.object({
    kind: z.literal("callout"),
    id: z.string(),
    tone: z.enum(["tip", "warning", "misconception"]),
    markdown: z.string(),
  }),
]);

/**
 * Structural validation only (id/stageId/title/order, content.type <->
 * content.canvas binding, per-action required fields for slide/quiz scenes;
 * content.html/widgetType presence for interactive scenes) — not a full
 * re-derivation of the Scene/Action/Slide/PPTElement universe as a parallel
 * zod schema. Deep PPTElement field shapes (e.g. a shape's `viewBox`) are not
 * re-checked here; @openmaic/renderer's SlideCanvas will simply skip an
 * element it can't render (see SlideElement.tsx's `default: return null`).
 */
const lectureSceneSchema = z.custom<LectureScene>(isValidLectureScene, {
  message: "invalid lecture scene",
});

const lectureDeckSchema = z.object({
  scenes: z.array(lectureSceneSchema),
});

const teacherNotesSchema = z.object({
  misconceptions: z.array(
    z.object({
      statement: z.string(),
      whyWrong: z.string(),
      correction: z.string(),
    }),
  ),
  suggestions: z.array(z.string()),
});

export const knowledgePointSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(KP_ID_PATTERN, "id must be a kebab-case slug"),
  title: z.string().min(1),
  module: z.string().min(1),
  difficulty: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
  ]),
  prerequisites: z.array(z.string()),
  conceptIds: z
    .array(
      z.string().regex(KP_ID_PATTERN, "conceptId must be a kebab-case slug"),
    )
    .optional(),
  status: z.enum(["draft", "published"]),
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
