import type { CodeConfig } from '@/lib/types/widgets';
import { getModelRequestHeaders } from '@/lib/client/model-headers';
import type { JudgeReport } from './runner';
import type { PublicCodeInsight } from '@/lib/personalization/types';

export interface DiagnosisResult {
  likelyCause: string;
  hint: string;
  knowledgePoint: string;
}

export async function diagnoseStoredSubmission(
  submissionId: string,
): Promise<PublicCodeInsight | null> {
  try {
    const res = await fetch('/api/code-diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getModelRequestHeaders() },
      body: JSON.stringify({ submissionId }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.success && data.insight ? (data.insight as PublicCodeInsight) : null;
  } catch {
    return null;
  }
}

/**
 * Diagnosis is advisory prose; the judge's verdict (lib/code-judge/runner.ts)
 * is the sole authority on pass/fail and is never revisited here. This call
 * only explains a non-AC verdict — callers should not invoke it after an AC
 * report.
 *
 * Redaction is enforced at the call site, not just documented: only
 * non-hidden, non-passing cases are included, and `exercise.solution` is
 * never read here at all (only `exercise.description` is sent).
 */
export async function diagnoseFailure(
  exercise: Pick<CodeConfig, 'description'>,
  studentCode: string,
  report: JudgeReport,
): Promise<DiagnosisResult | null> {
  const failingCases = report.cases
    .filter((c) => !c.isHidden && c.verdict !== 'AC')
    .map((c) => ({
      description: c.description,
      verdict: c.verdict,
      expectedOutput: c.expectedOutput,
      actualOutput: c.actualOutput,
      errorMessage: c.errorMessage,
      errorType: c.errorType,
    }));

  if (failingCases.length === 0) return null;

  try {
    const res = await fetch('/api/code-diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getModelRequestHeaders() },
      body: JSON.stringify({
        exerciseDescription: exercise.description,
        studentCode,
        verdict: report.verdict,
        failingCases,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.success || !data.diagnosis) return null;
    return data.diagnosis as DiagnosisResult;
  } catch {
    // Network/parse failure degrades to "no diagnosis" — the judge result
    // already rendered and stays authoritative either way.
    return null;
  }
}
