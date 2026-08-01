'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Plus, X } from 'lucide-react';
import type { TeacherNotes } from '@/lib/kp/types';

export interface TeacherNotesEditorProps {
  notes: TeacherNotes;
  onChange: (next: TeacherNotes) => void;
}

/** Teacher-only content (never rendered on the student page) — misconceptions have fixed cardinality (edit-in-place, matching the rule everywhere else); suggestions is a flat string array so it supports add/remove like ExerciseEditor's hints. */
export function TeacherNotesEditor({ notes, onChange }: TeacherNotesEditorProps) {
  function updateMisconception(index: number, patch: Partial<TeacherNotes['misconceptions'][number]>) {
    onChange({
      ...notes,
      misconceptions: notes.misconceptions.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    });
  }

  function updateSuggestion(index: number, value: string) {
    onChange({ ...notes, suggestions: notes.suggestions.map((s, i) => (i === index ? value : s)) });
  }

  function removeSuggestion(index: number) {
    onChange({ ...notes, suggestions: notes.suggestions.filter((_, i) => i !== index) });
  }

  function addSuggestion() {
    onChange({ ...notes, suggestions: [...notes.suggestions, ''] });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium">常见误区</p>
        {notes.misconceptions.map((m, i) => (
          <Card key={i}>
            <CardContent className="flex flex-col gap-2 pt-0">
              <div className="flex flex-col gap-1">
                <Label htmlFor={`misc-statement-${i}`} className="text-xs">
                  误区表述
                </Label>
                <Textarea
                  id={`misc-statement-${i}`}
                  className="min-h-14"
                  value={m.statement}
                  onChange={(e) => updateMisconception(i, { statement: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`misc-why-${i}`} className="text-xs">
                  为什么错
                </Label>
                <Textarea
                  id={`misc-why-${i}`}
                  className="min-h-14"
                  value={m.whyWrong}
                  onChange={(e) => updateMisconception(i, { whyWrong: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`misc-correction-${i}`} className="text-xs">
                  如何纠正
                </Label>
                <Textarea
                  id={`misc-correction-${i}`}
                  className="min-h-14"
                  value={m.correction}
                  onChange={(e) => updateMisconception(i, { correction: e.target.value })}
                />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">教学建议</p>
        {notes.suggestions.map((s, i) => (
          <div key={i} className="flex items-start gap-2">
            <Textarea className="min-h-14" value={s} onChange={(e) => updateSuggestion(i, e.target.value)} />
            <Button variant="ghost" size="icon" onClick={() => removeSuggestion(i)} aria-label={`删除建议 ${i + 1}`}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" className="self-start" onClick={addSuggestion}>
          <Plus className="h-4 w-4" /> 添加建议
        </Button>
      </div>
    </div>
  );
}
