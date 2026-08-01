'use client';

import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

export interface ModuleTabsProps {
  preview: ReactNode;
  editor: ReactNode;
  /**
   * Stretch to fill an ancestor with an explicit height, and let each tab
   * panel scroll internally (the KnowledgePointPage full-screen module
   * case). Default false: most embeddings (e.g. TeachPreview's 教师笔记
   * panel, sized naturally within an already-scrolling page) must NOT force
   * h-full, or a 100%-of-an-auto-height parent resolves to 0 and clips
   * every panel's content.
   */
  fill?: boolean;
}

/**
 * Thin "预览 / 编辑" tab wrapper shared by every module that supports
 * generated-content editing (讲解, 概念检查, 教师笔记). Radix Tabs unmounts
 * the inactive panel by default, which is fine here — edited values live in
 * the KnowledgePoint draft (via onDraftChange), not in the editor's own
 * state, so nothing is lost switching back and forth. 编程练习 does NOT use
 * this wrapper — its edit panel is an always-mounted overlay instead, see
 * ExerciseEditPanel.
 */
export function ModuleTabs({ preview, editor, fill = false }: ModuleTabsProps) {
  return (
    <Tabs defaultValue="preview" className={cn('flex flex-col gap-3', fill && 'h-full min-h-0')}>
      <TabsList className="w-fit">
        <TabsTrigger value="preview">预览</TabsTrigger>
        <TabsTrigger value="edit">编辑</TabsTrigger>
      </TabsList>
      <TabsContent value="preview" className={cn(fill && 'min-h-0 flex-1 overflow-y-auto')}>
        {preview}
      </TabsContent>
      <TabsContent value="edit" className={cn(fill && 'min-h-0 flex-1 overflow-y-auto')}>
        {editor}
      </TabsContent>
    </Tabs>
  );
}
