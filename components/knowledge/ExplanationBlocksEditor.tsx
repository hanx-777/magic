'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ExplanationBlock } from '@/lib/kp/types';

const KIND_LABEL: Record<ExplanationBlock['kind'], string> = {
  prose: '正文',
  example: '示例',
  callout: '提示框',
};

const TONE_LABEL: Record<'tip' | 'warning' | 'misconception', string> = {
  tip: '提示',
  warning: '警示',
  misconception: '常见误区',
};

export interface ExplanationBlocksEditorProps {
  blocks: ExplanationBlock[];
  onChange: (next: ExplanationBlock[]) => void;
}

/**
 * Edits the text scaffold behind a knowledge point's lecture deck. Only
 * existing blocks' text/title/tone are editable — adding, removing, or
 * reordering blocks is out of scope for this pass (regenerate already
 * covers "I want a different structure entirely"). KnowledgePointPage only
 * mounts this editor when `studentLecture.scenes` is empty — once a deck
 * exists it renders instead of this fallback, so editing here always reaches
 * what the student actually sees (see SlideTextEditor for the deck case).
 */
export function ExplanationBlocksEditor({ blocks, onChange }: ExplanationBlocksEditorProps) {
  function updateBlock(index: number, patch: Partial<ExplanationBlock>) {
    const next = blocks.map((b, i) => (i === index ? ({ ...b, ...patch } as ExplanationBlock) : b));
    onChange(next);
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        此处编辑的是讲解文本——这个知识点还没有讲解演示（PPT 幻灯片），学生看到的就是这段文字。
      </p>
      {blocks.map((block, i) => (
        <Card key={block.id}>
          <CardContent className="flex flex-col gap-3 pt-0">
            <div className="flex items-center justify-between">
              <Badge variant="secondary">{KIND_LABEL[block.kind]}</Badge>
            </div>

            {block.kind === 'example' && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`block-title-${block.id}`}>标题</Label>
                <Input
                  id={`block-title-${block.id}`}
                  value={block.title}
                  onChange={(e) => updateBlock(i, { title: e.target.value })}
                />
              </div>
            )}

            {block.kind === 'callout' && (
              <div className="flex flex-col gap-1.5">
                <Label>类型</Label>
                <Select
                  value={block.tone}
                  onValueChange={(tone) => updateBlock(i, { tone: tone as typeof block.tone })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(TONE_LABEL) as Array<keyof typeof TONE_LABEL>).map((tone) => (
                      <SelectItem key={tone} value={tone}>
                        {TONE_LABEL[tone]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`block-markdown-${block.id}`}>正文</Label>
              <Textarea
                id={`block-markdown-${block.id}`}
                className="min-h-32 font-mono text-sm"
                value={block.markdown}
                onChange={(e) => updateBlock(i, { markdown: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
