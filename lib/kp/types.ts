import type { QuizQuestion } from "@openmaic/dsl";
import type { CodeConfig, DiagramConfig } from "@/lib/types/widgets";
import type { LectureScene } from "@/lib/lecture/playback-engine";
import type { AssessmentTag } from "@/lib/knowledge/types";

/**
 * One knowledge-point document drives the entire student page
 * (app/learn/[kpId]/page.tsx) AND is exactly what the teacher-side
 * authoring workspace (Phase 5) produces and publishes — the two parts of
 * MAGIC's product share this one document, not two separate data models.
 */

/**
 * A lecture deck is a linear sequence of `@openmaic/dsl` Scenes (real PPT
 * slides, each carrying its own `actions[]` script — spotlight/laser/
 * whiteboard, single-narrator captions instead of TTS). `studentLecture` and
 * `teacherLecture` are genuinely independent decks generated from the same
 * source material, not one dataset with a visibility flag: the teacher deck
 * can carry extra teaching-note slides/callouts the student deck never sees.
 */
export interface LectureDeck {
  scenes: LectureScene[];
}

export type ExplanationBlock =
  | { kind: "prose"; id: string; markdown: string }
  | { kind: "example"; id: string; title: string; markdown: string }
  | {
      kind: "callout";
      id: string;
      tone: "tip" | "warning" | "misconception";
      markdown: string;
    };

/**
 * Concept-check questions are graded by lib/quiz/grading.ts, which is
 * deterministic only for 'single'/'multiple' (short_answer would need LLM
 * grading — deliberately out of scope, see lib/quiz/grading.ts).
 */
export type ConceptCheckQuestion = QuizQuestion & {
  type: "single" | "multiple";
  assessmentTags?: AssessmentTag[];
};

export interface TeacherNotes {
  misconceptions: Array<{
    statement: string;
    whyWrong: string;
    correction: string;
  }>;
  suggestions: string[];
}

export interface KnowledgePoint {
  schemaVersion: 1;
  id: string;
  title: string;
  module: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  prerequisites: string[];
  conceptIds?: string[];
  status: "draft" | "published";
  /**
   * The primary explanation surface: a real slide-by-slide lecture the
   * student steps or plays through. Falls back to `explanation` when empty
   * (legacy content, or a generation run that produced no deck).
   */
  studentLecture: LectureDeck;
  /** Teacher's own rehearsal/preview deck — independent content, not the student deck with a flag. */
  teacherLecture: LectureDeck;
  /** Text scaffold behind the lecture decks; also the fallback render path when a deck is empty. */
  explanation: ExplanationBlock[];
  visual?: DiagramConfig;
  conceptCheck: ConceptCheckQuestion[];
  /** MVP judges Python only — see lib/code-judge/runner.ts. */
  exercise: CodeConfig;
  /** Teacher-only; never rendered on the student page. */
  teacherNotes: TeacherNotes;
}
