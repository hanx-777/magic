import { describe, expect, it } from 'vitest';
import { normalizeOutput, outputsMatch } from '@/lib/code-judge/normalize';

describe('normalizeOutput', () => {
  it('normalizes CRLF to LF', () => {
    expect(normalizeOutput('a\r\nb\r\n')).toBe('a\nb');
  });

  it('trims trailing whitespace on each line', () => {
    expect(normalizeOutput('a  \nb\t\n')).toBe('a\nb');
  });

  it('drops trailing blank lines but keeps interior ones', () => {
    expect(normalizeOutput('a\n\nb\n\n\n')).toBe('a\n\nb');
  });

  it('is a no-op on already-clean output', () => {
    expect(normalizeOutput('1\n2\n3')).toBe('1\n2\n3');
  });

  it('handles empty output', () => {
    expect(normalizeOutput('')).toBe('');
    expect(normalizeOutput('\n\n\n')).toBe('');
  });
});

describe('outputsMatch', () => {
  it('matches despite trailing whitespace / newline differences', () => {
    expect(outputsMatch('1\n2\n', '1\n2')).toBe(true);
    expect(outputsMatch('1\r\n2\r\n', '1\n2\n')).toBe(true);
    expect(outputsMatch('1  \n2\n\n', '1\n2')).toBe(true);
  });

  it('does not match on real content differences', () => {
    expect(outputsMatch('1\n2', '1\n3')).toBe(false);
    expect(outputsMatch('1\n2', '1\n2\n3')).toBe(false);
  });

  it('is not fuzzy about interior whitespace', () => {
    expect(outputsMatch('1 2', '12')).toBe(false);
  });
});
