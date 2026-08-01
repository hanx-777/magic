'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { CodeEditor } from './CodeEditor';
import type { CodeConfig } from '@/lib/types/widgets';
import { Plus, X } from 'lucide-react';

export interface ExerciseEditorProps {
  exercise: CodeConfig;
  onChange: (next: CodeConfig) => void;
}

/**
 * Edits an AI-generated coding exercise's text content. `hints` supports
 * add/remove (a flat string array with no ids or cross-references — cheap
 * and a plausible real need). `testCases` values are editable but the list
 * itself is fixed cardinality (no add/remove) — the schema requires at
 * least one case, and "the AI got a test case wrong" is exactly the
 * complaint this editor exists to fix, without the extra complexity of
 * generating new case ids.
 */
export function ExerciseEditor({ exercise, onChange }: ExerciseEditorProps) {
  function patch(next: Partial<CodeConfig>) {
    onChange({ ...exercise, ...next });
  }

  function updateHint(index: number, value: string) {
    patch({ hints: exercise.hints.map((h, i) => (i === index ? value : h)) });
  }

  function removeHint(index: number) {
    patch({ hints: exercise.hints.filter((_, i) => i !== index) });
  }

  function addHint() {
    patch({ hints: [...exercise.hints, ''] });
  }

  function updateTestCase(index: number, fields: Partial<CodeConfig['testCases'][number]>) {
    patch({
      testCases: exercise.testCases.map((tc, i) => (i === index ? { ...tc, ...fields } : tc)),
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-3 pt-0">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="exercise-description">题目描述</Label>
            <Textarea
              id="exercise-description"
              className="min-h-24"
              value={exercise.description}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="exercise-starter">起始代码</Label>
            <CodeEditor
              id="exercise-starter"
              ariaLabel="起始代码"
              value={exercise.starterCode}
              onChange={(v) => patch({ starterCode: v })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="exercise-solution">参考答案</Label>
            <CodeEditor
              id="exercise-solution"
              ariaLabel="参考答案"
              value={exercise.solution}
              onChange={(v) => patch({ solution: v })}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-2 pt-0">
          <Label>提示</Label>
          {exercise.hints.map((hint, i) => (
            <div key={i} className="flex items-start gap-2">
              <Textarea className="min-h-16" value={hint} onChange={(e) => updateHint(i, e.target.value)} />
              <Button variant="ghost" size="icon" onClick={() => removeHint(i)} aria-label={`删除提示 ${i + 1}`}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" className="self-start" onClick={addHint}>
            <Plus className="h-4 w-4" /> 添加提示
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3 pt-0">
          <Label>测试用例</Label>
          {exercise.testCases.map((tc, i) => (
            <div key={tc.id} className="flex flex-col gap-2">
              {i > 0 && <Separator />}
              <div className="flex items-center justify-between">
                <Badge variant="secondary" className="font-mono">
                  {tc.id}
                </Badge>
                <div className="flex items-center gap-2">
                  <Label htmlFor={`tc-hidden-${tc.id}`} className="text-xs text-muted-foreground">
                    对学生隐藏
                  </Label>
                  <Switch
                    id={`tc-hidden-${tc.id}`}
                    checked={!!tc.isHidden}
                    onCheckedChange={(checked) => updateTestCase(i, { isHidden: checked })}
                  />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`tc-input-${tc.id}`} className="text-xs">
                    输入
                  </Label>
                  <Textarea
                    id={`tc-input-${tc.id}`}
                    className="min-h-16 font-mono text-sm"
                    value={tc.input}
                    onChange={(e) => updateTestCase(i, { input: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`tc-expected-${tc.id}`} className="text-xs">
                    期望输出
                  </Label>
                  <Textarea
                    id={`tc-expected-${tc.id}`}
                    className="min-h-16 font-mono text-sm"
                    value={tc.expected}
                    onChange={(e) => updateTestCase(i, { expected: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`tc-desc-${tc.id}`} className="text-xs">
                  说明（可选）
                </Label>
                <Input
                  id={`tc-desc-${tc.id}`}
                  value={tc.description ?? ''}
                  onChange={(e) => updateTestCase(i, { description: e.target.value })}
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
