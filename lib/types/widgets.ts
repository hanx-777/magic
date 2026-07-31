/**
 * Widget Configuration Types for the student knowledge-point page.
 *
 * Trimmed from OpenMAIC's original six Ultra-Interaction widget types down to
 * the two MAGIC's product actually uses: `diagram` (explanation visualization)
 * and `code` (the programming exercise, judged deterministically — see
 * lib/code-judge/).
 */

// ==================== Base Types ====================

export type WidgetType = 'diagram' | 'code';

// ==================== Diagram Widget ====================

export interface DiagramNode {
  id: string;
  label: string;
  position?: { x: number; y: number };
  details?: string;
  type?: 'default' | 'decision' | 'start' | 'end';
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface DiagramConfig {
  type: 'diagram';
  diagramType: 'flowchart' | 'mindmap' | 'hierarchy' | 'system';
  description: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  revealOrder?: string[]; // Node IDs in reveal sequence
}

// ==================== Code Widget ====================

/**
 * `input` is a Python snippet executed after `starterCode`/the student's
 * submission, in the same namespace — so it can call whatever
 * functions/classes the submission defines (e.g. `q = Queue(); q.push(1);
 * print(q.pop())`). `expected` is the exact stdout that snippet should
 * produce. See lib/code-judge/runner.ts for the deterministic executor.
 */
export interface CodeTestCase {
  id: string;
  input: string;
  expected: string;
  description?: string;
  isHidden?: boolean;
}

export interface CodeConfig {
  type: 'code';
  /** MVP judges Python only — lib/code-judge/runner.ts has no JS/TS/Java/C++ path. */
  language: 'python';
  description: string;
  starterCode: string;
  testCases: CodeTestCase[];
  hints: string[];
  solution: string;
}

// ==================== Union Types ====================

export type WidgetConfig = DiagramConfig | CodeConfig;
