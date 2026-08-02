/**
 * Collapses the many ways students write the same topic into one key.
 *
 * This is the mechanical half of keeping the teacher's queue showing *demand*
 * rather than noise: 「二叉树 遍历」/「二叉树，遍历」/「二叉树遍历」/ full-width
 * variants all land on one row, so the vote count means something.
 *
 * It deliberately stops at mechanical equivalence. Semantic near-duplicates
 * (「树的遍历」vs「二叉树遍历」) are NOT caught here and are not meant to be —
 * catching them would need an LLM call on every submit, which is exactly the
 * per-request cost this feature is designed to avoid. They are handled by
 * type-ahead suggestion at submit time and by the teacher's merge action.
 * Please don't "fix" this by adding a model call.
 */
export function normalizeTopic(input: string): string {
  return (
    input
      // NFKC folds full-width Latin/digits onto ASCII, so ＢＦＳ === BFS.
      .normalize('NFKC')
      .toLowerCase()
      // Whitespace, punctuation and symbols carry no meaning in a topic name
      // and are exactly where the same phrase diverges between typists.
      .replace(/[\s\p{P}\p{S}]/gu, '')
  );
}

/** Trimmed display form. The raw text is kept for the teacher to read. */
export function cleanTopic(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

export const TOPIC_MIN_LENGTH = 2;
export const TOPIC_MAX_LENGTH = 60;

/** null when acceptable, otherwise a message safe to show the student. */
export function validateTopic(input: string): string | null {
  const cleaned = cleanTopic(input);
  if (cleaned.length < TOPIC_MIN_LENGTH) return '请把想学的内容写清楚一点（至少 2 个字）';
  if (cleaned.length > TOPIC_MAX_LENGTH) return `太长了，请控制在 ${TOPIC_MAX_LENGTH} 字以内`;
  // A topic made entirely of punctuation normalizes to '' and would collide
  // with every other such submission on the UNIQUE key.
  if (normalizeTopic(cleaned).length === 0) return '请输入一个具体的知识点名称';
  return null;
}
