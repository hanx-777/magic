'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { gradeChoiceQuestions, toArray, type QuestionResult } from '@/lib/quiz/grading';
import type { ConceptCheckQuestion } from '@/lib/kp/types';

export interface ConceptCheckProps {
  questions: ConceptCheckQuestion[];
  /** Called with the graded answers on submit, so they can be persisted. */
  onSubmitted?: (
    answers: Array<{ questionId: string; selected: string[]; isCorrect: boolean }>,
  ) => void;
  /** A previous attempt's answers, restored so a refresh doesn't erase work. */
  initialAnswers?: Record<string, string[]>;
}

/**
 * A concept check is a few single/multiple-choice questions graded instantly
 * and deterministically by lib/quiz/grading.ts — no LLM call, no
 * short_answer support (that would need one).
 *
 * Grading stays entirely local; `onSubmitted` only reports the outcome.
 * Keeping the judgement client-side means the answer key has to be in the
 * page anyway (it already is, to show explanations), so moving grading to
 * the server would add a round trip and change nothing about what a curious
 * student can see.
 */
export function ConceptCheck({ questions, onSubmitted, initialAnswers }: ConceptCheckProps) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>(initialAnswers ?? {});
  const [results, setResults] = useState<QuestionResult[] | null>(null);

  const allAnswered = questions.every((q) => toArray(answers[q.id]).length > 0);
  const answeredCount = questions.filter((q) => toArray(answers[q.id]).length > 0).length;

  const handleSelect = (question: ConceptCheckQuestion, value: string) => {
    if (results) return; // locked after submit
    setAnswers((prev) => {
      if (question.type === 'single') return { ...prev, [question.id]: value };
      const current = toArray(prev[question.id]);
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      return { ...prev, [question.id]: next };
    });
  };

  const handleSubmit = () => {
    const graded = gradeChoiceQuestions(questions, answers);
    setResults(graded);
    onSubmitted?.(
      graded.map((r) => ({
        questionId: r.questionId,
        selected: toArray(answers[r.questionId]),
        isCorrect: r.correct === true,
      })),
    );
  };

  const resultFor = (id: string) => results?.find((r) => r.questionId === id);

  return (
    <div className="flex flex-col gap-5" id="kp-check">
      {!results && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              已答 {answeredCount} / {questions.length}
            </span>
          </div>
          <Progress value={(answeredCount / questions.length) * 100} />
        </div>
      )}
      {questions.map((q, qi) => {
        const result = resultFor(q.id);
        const selected = toArray(answers[q.id]);
        return (
          <div key={q.id} className="flex flex-col gap-2">
            <p className="text-sm font-medium">
              {qi + 1}. {q.question}
            </p>
            <div className="flex flex-col gap-1.5">
              {(q.options ?? []).map((opt) => {
                const isSelected = selected.includes(opt.value);
                const isCorrectOption = q.answer?.includes(opt.value);
                return (
                  <motion.button
                    key={opt.value}
                    type="button"
                    disabled={!!results}
                    onClick={() => handleSelect(q, opt.value)}
                    whileTap={{ scale: 0.98 }}
                    animate={result ? { scale: [1, 1.02, 1] } : undefined}
                    transition={{ duration: 0.25 }}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                      isSelected ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/50',
                      result && isCorrectOption && 'border-emerald-600/50 bg-emerald-600/5',
                      result && isSelected && !isCorrectOption && 'border-red-600/50 bg-red-600/5',
                    )}
                  >
                    {q.type === 'multiple' ? (
                      // A real Checkbox (Radix) renders as its own <button
                      // role="checkbox">, which is invalid nested inside this
                      // option's own <button> and breaks hydration — this is
                      // a plain visual square (purely indicative; the click
                      // handler lives on the wrapping button).
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border',
                          isSelected ? 'border-primary bg-primary' : 'border-muted-foreground',
                        )}
                      >
                        {isSelected && <Check className="h-3 w-3 text-primary-foreground" />}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          'h-3.5 w-3.5 shrink-0 rounded-full border',
                          isSelected ? 'border-primary bg-primary' : 'border-muted-foreground',
                        )}
                      />
                    )}
                    <span>{opt.label}</span>
                  </motion.button>
                );
              })}
            </div>
            <AnimatePresence>
              {result && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                  className={cn('text-xs', result.correct ? 'text-emerald-600' : 'text-red-600')}
                >
                  {result.correct ? '回答正确' : '回答有误'}
                  {q.analysis ? ` — ${q.analysis}` : ''}
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        );
      })}

      {!results && (
        <Button size="sm" className="self-start" disabled={!allAnswered} onClick={handleSubmit}>
          提交
        </Button>
      )}
    </div>
  );
}
