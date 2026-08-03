/**
 * Simplified prompt system type definitions
 */

/**
 * Prompt template identifier
 */
export type PromptId =
  | "code-diagnose"
  | "kp-author"
  | "student-lecture"
  | "teacher-lecture"
  | "simulation-content"
  | "game-content"
  | "visualization3d-content"
  | "procedural-skill-content"
  | "exercise-studio"
  | "exercise-explain"
  | "exercise-solution";

/**
 * Snippet identifier — no fixed catalog anymore (the OpenMAIC-era snippets
 * were all for deleted classroom-generation prompts); reusable but freeform.
 */
export type SnippetId = string;

/**
 * Loaded prompt template
 */
export interface LoadedPrompt {
  id: PromptId;
  systemPrompt: string;
  userPromptTemplate: string;
}
