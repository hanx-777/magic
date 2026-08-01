'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ConceptCheckQuestion } from '@/lib/kp/types';

export interface ConceptCheckEditorProps {
  questions: ConceptCheckQuestion[];
  onChange: (next: ConceptCheckQuestion[]) => void;
}

/**
 * Edits existing concept-check questions in place — stem, option labels
 * (option `value`s stay fixed since `answer` references them by value;
 * exposing `value` for editing risks silently breaking the correctness
 * reference for zero UX gain, a teacher only needs to change what students
 * read), which option(s) are correct, and the analysis text. Adding/removing
 * questions or options is out of scope (regenerate covers "wrong number of
 * questions"; the module itself only exists when conceptCheck is non-empty,
 * so removing the last question mid-edit would need extra handling that
 * isn't worth it for this pass).
 */
export function ConceptCheckEditor({ questions, onChange }: ConceptCheckEditorProps) {
  function updateQuestion(index: number, patch: Partial<ConceptCheckQuestion>) {
    onChange(questions.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  }

  function toggleAnswer(index: number, value: string) {
    const q = questions[index];
    const current = q.answer ?? [];
    if (q.type === 'single') {
      updateQuestion(index, { answer: [value] });
      return;
    }
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    updateQuestion(index, { answer: next });
  }

  return (
    <div className="flex flex-col gap-4">
      {questions.map((q, i) => (
        <Card key={q.id}>
          <CardContent className="flex flex-col gap-3 pt-0">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`q-stem-${q.id}`}>题干</Label>
              <Textarea
                id={`q-stem-${q.id}`}
                className="min-h-20"
                value={q.question}
                onChange={(e) => updateQuestion(i, { question: e.target.value })}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>题型</Label>
              <Select
                value={q.type}
                onValueChange={(type) => {
                  const nextType = type as ConceptCheckQuestion['type'];
                  const patch: Partial<ConceptCheckQuestion> = { type: nextType };
                  if (nextType === 'single' && (q.answer?.length ?? 0) > 1) {
                    patch.answer = q.answer!.slice(0, 1);
                  }
                  updateQuestion(i, patch);
                }}
              >
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="single">单选</SelectItem>
                  <SelectItem value="multiple">多选</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label>选项（勾选标记正确答案）</Label>
              {(q.options ?? []).map((opt, optIndex) => {
                const checked = (q.answer ?? []).includes(opt.value);
                return (
                  <div key={opt.value} className="flex items-center gap-2">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleAnswer(i, opt.value)}
                      aria-label={`标记选项 ${optIndex + 1} 为正确答案`}
                    />
                    <Input
                      value={opt.label}
                      onChange={(e) => {
                        const nextOptions = (q.options ?? []).map((o, oi) =>
                          oi === optIndex ? { ...o, label: e.target.value } : o,
                        );
                        updateQuestion(i, { options: nextOptions });
                      }}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`q-analysis-${q.id}`}>解析</Label>
              <Textarea
                id={`q-analysis-${q.id}`}
                className="min-h-16"
                placeholder="向学生解释为什么这是正确答案"
                value={q.analysis ?? ''}
                onChange={(e) => updateQuestion(i, { analysis: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
