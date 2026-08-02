'use client';

import { produce } from 'immer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { LectureScene } from '@/lib/lecture/types';
import type { PPTShapeElement, PPTTextElement } from '@openmaic/dsl';

function isEditableTextElement(
  el: { type: string },
): el is PPTTextElement | (PPTShapeElement & { text: NonNullable<PPTShapeElement['text']> }) {
  return el.type === 'text' || (el.type === 'shape' && Boolean((el as PPTShapeElement).text));
}

export interface SlideTextEditorProps {
  scenes: LectureScene[];
  onChange: (next: LectureScene[]) => void;
}

/**
 * Edits the text that actually renders on the student-facing lecture deck —
 * the fix for the gap where a teacher edited `kp.explanation` and the change
 * was invisible, because a non-empty `studentLecture` always wins over the
 * `explanation` fallback (see KnowledgePointPage's `renderLectureContent`).
 * This is deliberately a flat form over existing text slots (slide text/shape
 * labels + narration), not a slide canvas editor: adding, removing, or
 * repositioning elements is out of scope, same boundary
 * ExplanationBlocksEditor already draws for its own content.
 *
 * Content edited here is HTML (see lib/lecture/sanitize.ts) and is
 * re-sanitized server-side at publish/update time — this component does not
 * sanitize on every keystroke, so paste-and-edit stays responsive.
 */
export function SlideTextEditor({ scenes, onChange }: SlideTextEditorProps) {
  function updateTextElement(sceneIndex: number, elementId: string, value: string) {
    onChange(
      produce(scenes, (draft) => {
        const scene = draft[sceneIndex];
        if (scene.type !== 'slide') return;
        const el = scene.content.canvas.elements.find((e) => e.id === elementId);
        if (!el) return;
        if (el.type === 'text') el.content = value;
        else if (el.type === 'shape' && el.text) el.text.content = value;
      }),
    );
  }

  function updateSpeech(sceneIndex: number, actionId: string, value: string) {
    onChange(
      produce(scenes, (draft) => {
        const action = draft[sceneIndex].actions?.find((a) => a.id === actionId);
        if (action && action.type === 'speech') action.text = value;
      }),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        编辑的是学生实际看到的幻灯片文字与旁白。增删页面或调整版式不在此范围——需要不同结构时用「重新生成」。
      </p>
      {scenes.map((scene, sceneIndex) => {
        if (scene.type !== 'slide') {
          return (
            <Card key={scene.id}>
              <CardHeader>
                <CardTitle className="text-sm font-medium">
                  第 {sceneIndex + 1} 页 · {scene.title}
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <p className="text-xs text-muted-foreground">
                  这是一个互动组件页面，文字嵌在生成的组件里，本次不支持直接编辑。
                </p>
              </CardContent>
            </Card>
          );
        }

        const textElements = scene.content.canvas.elements.filter(isEditableTextElement);
        const speeches = (scene.actions ?? []).filter((a) => a.type === 'speech');

        if (textElements.length === 0 && speeches.length === 0) return null;

        return (
          <Card key={scene.id}>
            <CardHeader>
              <CardTitle className="text-sm font-medium">
                第 {sceneIndex + 1} 页 · {scene.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 pt-0">
              {textElements.map((el) => (
                <div key={el.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <Label htmlFor={`slide-text-${el.id}`}>
                      {el.type === 'text' ? '文字' : '形状文字'}
                    </Label>
                    <Badge variant="secondary" className="text-[10px]">
                      支持简单 HTML，如 &lt;b&gt;
                    </Badge>
                  </div>
                  <Textarea
                    id={`slide-text-${el.id}`}
                    className="min-h-20 font-mono text-sm"
                    value={el.type === 'text' ? el.content : (el.text?.content ?? '')}
                    onChange={(e) => updateTextElement(sceneIndex, el.id, e.target.value)}
                  />
                </div>
              ))}
              {speeches.map((a) => (
                <div key={a.id} className="flex flex-col gap-1.5">
                  <Label htmlFor={`slide-speech-${a.id}`}>旁白</Label>
                  <Textarea
                    id={`slide-speech-${a.id}`}
                    className="min-h-16 text-sm"
                    value={a.type === 'speech' ? a.text : ''}
                    onChange={(e) => updateSpeech(sceneIndex, a.id, e.target.value)}
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
