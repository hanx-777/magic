/**
 * The only place fuzziness is allowed to exist in the judge. Everywhere else
 * comparison is exact string equality, so a submission's pass/fail verdict
 * is the same today as it will be tomorrow.
 *
 * Rules: normalize line endings, trim trailing whitespace on each line, and
 * drop trailing blank lines (so a stray trailing `print()` doesn't fail an
 * otherwise-correct submission). Nothing else — no numeric tolerance, no
 * whitespace-insensitive diffing.
 */
export function normalizeOutput(raw: string): string {
  const withUnixNewlines = raw.replace(/\r\n/g, '\n');
  const lines = withUnixNewlines.split('\n').map((line) => line.replace(/[ \t]+$/, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n');
}

export function outputsMatch(actual: string, expected: string): boolean {
  return normalizeOutput(actual) === normalizeOutput(expected);
}
