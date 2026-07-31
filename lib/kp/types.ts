import type { QuizQuestion } from '@openmaic/dsl';
import type { CodeConfig, DiagramConfig } from '@/lib/types/widgets';

/**
 * One knowledge-point document drives the entire student page
 * (app/learn/[kpId]/page.tsx) AND is exactly what the teacher-side
 * authoring workspace (Phase 5) produces and publishes — the two parts of
 * MAGIC's product share this one document, not two separate data models.
 */

export type ExplanationBlock =
  | { kind: 'prose'; id: string; markdown: string }
  | { kind: 'example'; id: string; title: string; markdown: string }
  | { kind: 'callout'; id: string; tone: 'tip' | 'warning' | 'misconception'; markdown: string };

/**
 * Concept-check questions are graded by lib/quiz/grading.ts, which is
 * deterministic only for 'single'/'multiple' (short_answer would need LLM
 * grading — deliberately out of scope, see lib/quiz/grading.ts).
 */
export type ConceptCheckQuestion = QuizQuestion & { type: 'single' | 'multiple' };

export interface TeacherNotes {
  misconceptions: Array<{ statement: string; whyWrong: string; correction: string }>;
  suggestions: string[];
}

export interface KnowledgePoint {
  schemaVersion: 1;
  id: string;
  title: string;
  module: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  prerequisites: string[];
  status: 'draft' | 'published';
  explanation: ExplanationBlock[];
  visual?: DiagramConfig;
  conceptCheck: ConceptCheckQuestion[];
  /** MVP judges Python only — see lib/code-judge/runner.ts. */
  exercise: CodeConfig;
  /** Teacher-only; never rendered on the student page. */
  teacherNotes: TeacherNotes;
}
