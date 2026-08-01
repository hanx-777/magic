'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { ExerciseEditor } from './ExerciseEditor';
import type { CodeConfig } from '@/lib/types/widgets';
import { cn } from '@/lib/utils';

export interface ExerciseEditPanelProps {
  exercise: CodeConfig;
  onChange: (next: CodeConfig) => void;
}

/**
 * Sits above PyodideRunner as an always-optional, collapsible overlay —
 * deliberately NOT a preview/edit tab swap like the other modules, because
 * PyodideRunner must stay mounted the whole time (see KnowledgePointPage):
 * opening/closing this panel must never remount it, or a student/teacher's
 * in-progress code, run results, and revealed-hints progress would be lost.
 */
export function ExerciseEditPanel({ exercise, onChange }: ExerciseEditPanelProps) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="w-full justify-between rounded-lg px-4 py-3">
          编辑练习内容
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t p-4">
        <ExerciseEditor exercise={exercise} onChange={onChange} />
      </CollapsibleContent>
    </Collapsible>
  );
}
