import type { LanguageModel } from 'ai';
import type { z } from 'zod';
import { callLLM } from '@/lib/ai/llm';
import { extractJson, stripCodeFence } from '@/lib/ai/extract-json';
import { zodRetryValidate } from '@/lib/ai/schema-retry';
import { buildPrompt, type PromptId } from '@/lib/prompts';
import { createLogger } from '@/lib/logger';
import type { LectureDeck } from '@/lib/kp/types';
import type { LectureScene } from '@/lib/lecture/types';
import { assembleInteractiveScene, assembleSlideScene } from './assemble';
import {
  studentLectureOutputSchema,
  teacherLectureOutputSchema,
  type SimpleInteractiveScene,
} from './schema';

const log = createLogger('LectureGeneration');

const THINKING_DISABLED = { mode: 'disabled', enabled: false } as const;
const LANGUAGE_DIRECTIVE = '请使用中文作为界面语言和所有可见文本，不要输出英文占位内容。';

/**
 * One retry (two attempts total) per call site. This is the fix for the
 * known gap where a single zod validation failure failed the whole
 * generation run — see zodRetryValidate, which feeds the specific error
 * back into the retry's prompt instead of just asking the model to guess
 * again. Bounded at 1: generation is already 3-5 real calls at 2.5-5 minutes
 * total, and each site still degrades gracefully on final failure (empty
 * deck, or one dropped widget scene) rather than blocking the rest of the
 * knowledge point.
 */
const GENERATION_RETRIES = 1;

export interface LectureGenerationInput {
  model: LanguageModel;
  title: string;
  module: string;
  /** Flattened explanation markdown (from the already-generated ExplanationBlock[]) — shared context for both decks. */
  explanationText: string;
  misconceptions: string;
  suggestions: string;
  /** Used as every generated Scene's `stageId` — the knowledge point's id. */
  stageId: string;
  /** P3: lets a cancelled generation task (lib/generation/run-task.ts)
   * interrupt an in-flight call instead of waiting for it to finish on its
   * own. Optional so callers outside the task runner (none currently, but
   * nothing requires one) aren't forced to construct one. */
  abortSignal?: AbortSignal;
}

export interface LectureGenerationResult {
  studentLecture: LectureDeck;
  teacherLecture: LectureDeck;
}

/**
 * Parses and validates one LLM JSON response, logging a truncated snippet of
 * the raw text on failure before rethrowing. A bare ZodError alone doesn't
 * say what the model actually produced, which makes "is this a prompt
 * clarity problem or a real bug" undiagnosable after the fact — this call is
 * expensive enough (minutes, real tokens) that losing the raw output on a
 * validation failure is a real cost, not just a convenience.
 */
function parseWithLogging<T>(schema: z.ZodType<T>, raw: string, source: string): T {
  try {
    return schema.parse(extractJson(raw));
  } catch (error) {
    log.warn(`${source} output failed validation, raw response (truncated):\n${raw.slice(0, 4000)}`);
    throw error;
  }
}

/**
 * Produces both decks in parallel (they're independent — the teacher deck is
 * not "the student deck plus notes", it's generated fresh from
 * explanation+teacherNotes). Each deck degrades to `{ scenes: [] }` on
 * failure rather than throwing, so a lecture-generation problem never blocks
 * publishing the rest of the knowledge point (explanation/conceptCheck/
 * exercise) — the student page's LecturePlayer already falls back to
 * ExplanationBlocks when a deck is empty.
 */
export async function generateLectureDecks(input: LectureGenerationInput): Promise<LectureGenerationResult> {
  const [studentLecture, teacherLecture] = await Promise.all([
    generateStudentLecture(input).catch((error) => {
      log.warn('Student lecture generation failed, falling back to empty deck', error);
      return { scenes: [] };
    }),
    generateTeacherLecture(input).catch((error) => {
      log.warn('Teacher lecture generation failed, falling back to empty deck', error);
      return { scenes: [] };
    }),
  ]);
  return { studentLecture, teacherLecture };
}

async function generateStudentLecture(input: LectureGenerationInput): Promise<LectureDeck> {
  const prompt = buildPrompt('student-lecture', {
    title: input.title,
    module: input.module,
    explanation: input.explanationText,
  });
  if (!prompt) throw new Error('Failed to load the student-lecture prompt template');

  const { text } = await callLLM(
    {
      model: input.model,
      system: prompt.system,
      prompt: prompt.user,
      maxOutputTokens: 12000,
      abortSignal: input.abortSignal,
    },
    'student-lecture',
    { retries: GENERATION_RETRIES, validate: zodRetryValidate(studentLectureOutputSchema) },
    THINKING_DISABLED,
  );
  const parsed = parseWithLogging(studentLectureOutputSchema, text, 'student-lecture');

  const scenes: LectureScene[] = [];
  for (const scene of parsed.scenes) {
    if (scene.type === 'slide') {
      scenes.push(assembleSlideScene(scene, scenes.length, input.stageId));
      continue;
    }
    // 'interactive' — a second LLM call generates the widget's self-contained
    // HTML. If it fails, drop just this one scene; the rest of the deck ships.
    try {
      const html = await generateWidgetHtml(input.model, scene, input.abortSignal);
      scenes.push(assembleInteractiveScene(scene, html, scenes.length, input.stageId));
    } catch (error) {
      log.warn(`Widget generation failed for scene "${scene.id}" (${scene.widgetType}), dropping it`, error);
    }
  }
  return { scenes };
}

async function generateTeacherLecture(input: LectureGenerationInput): Promise<LectureDeck> {
  const prompt = buildPrompt('teacher-lecture', {
    title: input.title,
    module: input.module,
    explanation: input.explanationText,
    misconceptions: input.misconceptions,
    suggestions: input.suggestions,
  });
  if (!prompt) throw new Error('Failed to load the teacher-lecture prompt template');

  const { text } = await callLLM(
    {
      model: input.model,
      system: prompt.system,
      prompt: prompt.user,
      maxOutputTokens: 10000,
      abortSignal: input.abortSignal,
    },
    'teacher-lecture',
    { retries: GENERATION_RETRIES, validate: zodRetryValidate(teacherLectureOutputSchema) },
    THINKING_DISABLED,
  );
  const parsed = parseWithLogging(teacherLectureOutputSchema, text, 'teacher-lecture');
  return { scenes: parsed.scenes.map((scene, i) => assembleSlideScene(scene, i, input.stageId)) };
}

async function generateWidgetHtml(
  model: LanguageModel,
  scene: SimpleInteractiveScene,
  abortSignal?: AbortSignal,
): Promise<string> {
  const promptId = `${scene.widgetType}-content` as PromptId;
  const prompt = buildPrompt(promptId, { ...scene.widgetVariables, languageDirective: LANGUAGE_DIRECTIVE });
  if (!prompt) throw new Error(`Failed to load the ${promptId} prompt template`);

  const { text } = await callLLM(
    { model, system: prompt.system, prompt: prompt.user, maxOutputTokens: 20000, abortSignal },
    promptId,
    {
      retries: GENERATION_RETRIES,
      // Not a JSON schema — the "shape" being checked is just "did this
      // actually come back as an HTML document", same as the throw below.
      validate: (t) =>
        /<html[\s>]/i.test(stripCodeFence(t))
          ? true
          : '你上一次的输出不是一个完整的 HTML 文档（缺少 <html> 标签）。请只输出以 <html> 开头、</html> 结尾的完整文档，不要包含代码围栏或其他说明文字。',
    },
    THINKING_DISABLED,
  );
  const html = stripCodeFence(text);
  if (!/<html[\s>]/i.test(html)) {
    throw new Error(`${promptId} output does not look like an HTML document`);
  }
  return html;
}
