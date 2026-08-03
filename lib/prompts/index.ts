/**
 * Prompt System - Simplified prompt management
 *
 * Features:
 * - File-based prompt storage in templates/
 * - Snippet composition via {{snippet:name}} syntax
 * - Conditional blocks via {{#if flag}}...{{/if}} syntax
 * - Variable interpolation via {{variable}} syntax
 */

// Types
import type { PromptId } from "./types";
export type { PromptId, SnippetId, LoadedPrompt } from "./types";

// Loader functions
export {
  loadPrompt,
  loadSnippet,
  buildPrompt,
  interpolateVariables,
  processSnippets,
  processConditionalBlocks,
} from "./loader";

// Prompt IDs constant
export const PROMPT_IDS = {
  CODE_DIAGNOSE: "code-diagnose",
  KP_AUTHOR: "kp-author",
  STUDENT_LECTURE: "student-lecture",
  TEACHER_LECTURE: "teacher-lecture",
  SIMULATION_CONTENT: "simulation-content",
  GAME_CONTENT: "game-content",
  VISUALIZATION3D_CONTENT: "visualization3d-content",
  PROCEDURAL_SKILL_CONTENT: "procedural-skill-content",
  EXERCISE_STUDIO: "exercise-studio",
  EXERCISE_EXPLAIN: "exercise-explain",
  EXERCISE_SOLUTION: "exercise-solution",
} as const satisfies Record<string, PromptId>;
