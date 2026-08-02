import { z } from 'zod';

/**
 * The LLM never produces a full `Scene`/`PPTElement`/`Action` directly — that
 * shape carries a lot of fields (rotate, fixedRatio, viewBox, theme, …) that
 * are either constant for this app or pure rendering plumbing. It produces
 * this narrower shape instead; `lib/lecture/generation/assemble.ts` expands
 * it into the real DSL types deterministically. Same split as the code judge:
 * the model supplies content, fixed code supplies mechanics.
 */

const simpleTextElementSchema = z.object({
  kind: z.literal('text'),
  id: z.string().min(1),
  left: z.number(),
  top: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  html: z.string().min(1),
});

const simpleShapeElementSchema = z.object({
  kind: z.literal('shape'),
  id: z.string().min(1),
  left: z.number(),
  top: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  shape: z.enum(['rectangle', 'circle', 'triangle']),
  fill: z.string().min(1),
  label: z.string().optional(),
});

export const simpleElementSchema = z.discriminatedUnion('kind', [
  simpleTextElementSchema,
  simpleShapeElementSchema,
]);
export type SimpleElement = z.infer<typeof simpleElementSchema>;

const speechActionSchema = z.object({ type: z.literal('speech'), text: z.string().min(1) });
const spotlightActionSchema = z.object({
  type: z.literal('spotlight'),
  target: z.string().min(1),
  dimOpacity: z.number().min(0).max(1).optional(),
});
const laserActionSchema = z.object({
  type: z.literal('laser'),
  target: z.string().min(1),
  color: z.string().optional(),
});
const wbOpenActionSchema = z.object({ type: z.literal('wb_open') });
const wbCloseActionSchema = z.object({ type: z.literal('wb_close') });
const wbDrawTextActionSchema = z.object({
  type: z.literal('wb_draw_text'),
  content: z.string().min(1),
  x: z.number(),
  y: z.number(),
  width: z.number().positive().optional(),
  fontSize: z.number().positive().optional(),
});
const wbDrawShapeActionSchema = z.object({
  type: z.literal('wb_draw_shape'),
  shape: z.enum(['rectangle', 'circle', 'triangle']),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  fillColor: z.string().optional(),
});
const wbDrawLineActionSchema = z.object({
  type: z.literal('wb_draw_line'),
  // Required (unlike @openmaic/dsl's own optional elementId) so a later
  // wb_delete in the same action script always has something to reference —
  // an addressable line is the only new element kind this pass adds that
  // wb_delete can target.
  elementId: z.string().min(1),
  startX: z.number(),
  startY: z.number(),
  endX: z.number(),
  endY: z.number(),
  color: z.string().optional(),
  width: z.number().positive().optional(),
  style: z.enum(['solid', 'dashed']).optional(),
  points: z
    .tuple([z.enum(['', 'arrow']), z.enum(['', 'arrow'])])
    .optional(),
});
const wbClearActionSchema = z.object({ type: z.literal('wb_clear') });
const wbDeleteActionSchema = z.object({
  type: z.literal('wb_delete'),
  elementId: z.string().min(1),
});
const widgetHighlightActionSchema = z.object({
  type: z.literal('widget_highlight'),
  target: z.string().min(1),
  content: z.string().optional(),
});
const widgetSetStateActionSchema = z.object({
  type: z.literal('widget_setState'),
  state: z.record(z.string(), z.unknown()),
  content: z.string().optional(),
});
const widgetAnnotationActionSchema = z.object({
  type: z.literal('widget_annotation'),
  target: z.string().min(1),
  content: z.string().optional(),
});
const widgetRevealActionSchema = z.object({
  type: z.literal('widget_reveal'),
  target: z.string().min(1),
  content: z.string().optional(),
});

/**
 * The action vocabulary a 'slide' scene may use — a deliberately narrow
 * subset of the full Action union (see @openmaic/dsl/action.ts). Widened
 * from 7 to 10 kinds (P4): wb_draw_line/wb_clear/wb_delete are the same
 * "draw/erase something on the whiteboard" family as the original
 * wb_draw_text/wb_draw_shape, so they slot into the same schema and
 * assemble.ts expansion pattern without a new category of risk. The
 * remaining un-generated kinds (wb_draw_chart/latex/table/code, wb_edit_code)
 * have materially more complex parameters and are left for a future pass;
 * discussion/play_video are architecturally out of scope (multi-agent and
 * real video assets respectively, neither of which this product has).
 */
export const slideActionSchema = z.discriminatedUnion('type', [
  speechActionSchema,
  spotlightActionSchema,
  laserActionSchema,
  wbOpenActionSchema,
  wbCloseActionSchema,
  wbDrawTextActionSchema,
  wbDrawShapeActionSchema,
  wbDrawLineActionSchema,
  wbClearActionSchema,
  wbDeleteActionSchema,
]);
export type SimpleSlideAction = z.infer<typeof slideActionSchema>;

/** The action vocabulary an 'interactive' scene may use. */
export const interactiveActionSchema = z.discriminatedUnion('type', [
  speechActionSchema,
  widgetHighlightActionSchema,
  widgetSetStateActionSchema,
  widgetAnnotationActionSchema,
  widgetRevealActionSchema,
]);
export type SimpleInteractiveAction = z.infer<typeof interactiveActionSchema>;

const slideSceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  type: z.literal('slide'),
  elements: z.array(simpleElementSchema).min(1).max(24),
  actions: z.array(slideActionSchema).min(1).max(16),
});
export type SimpleSlideScene = z.infer<typeof slideSceneSchema>;

export const WIDGET_TYPES = ['simulation', 'game', 'visualization3d', 'procedural-skill'] as const;

const interactiveSceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  type: z.literal('interactive'),
  widgetType: z.enum(WIDGET_TYPES),
  // Forwarded verbatim as buildPrompt() variables for the matching
  // `<widgetType>-content` template — each widget type's own system/user.md
  // documents its exact expected keys (see lib/prompts/templates/student-lecture/system.md
  // for the per-type reference table given to the model).
  widgetVariables: z.record(z.string(), z.string()),
  actions: z.array(interactiveActionSchema).min(1).max(10),
});
export type SimpleInteractiveScene = z.infer<typeof interactiveSceneSchema>;

export const studentLectureOutputSchema = z.object({
  scenes: z.array(z.discriminatedUnion('type', [slideSceneSchema, interactiveSceneSchema])).min(1).max(8),
});
export type StudentLectureOutput = z.infer<typeof studentLectureOutputSchema>;

export const teacherLectureOutputSchema = z.object({
  scenes: z.array(slideSceneSchema).min(1).max(6),
});
export type TeacherLectureOutput = z.infer<typeof teacherLectureOutputSchema>;
