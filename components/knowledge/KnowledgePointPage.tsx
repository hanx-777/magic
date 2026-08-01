'use client';

import { ExplanationBlocks } from './ExplanationBlocks';
import { ExplanationBlocksEditor } from './ExplanationBlocksEditor';
import { ConceptCheckEditor } from './ConceptCheckEditor';
import { ModuleTabs } from './ModuleTabs';
import { DiagramView } from './DiagramView';
import { ConceptCheck } from './ConceptCheck';
import { ModuleSwitcher, type ModuleDef } from './ModuleSwitcher';
import { PyodideRunner } from '@/components/code-judge/PyodideRunner';
import { ExerciseEditPanel } from '@/components/code-judge/ExerciseEditPanel';
import { LecturePlayer } from '@/components/lecture/LecturePlayer';
import type { KnowledgePoint } from '@/lib/kp/types';

export interface KnowledgePointPageProps {
  kp: KnowledgePoint;
  embedded?: boolean;
  /** Teacher authoring workspace only — lets each module surface a "编辑" tab/panel over its text content. */
  editable?: boolean;
  onDraftChange?: (recipe: (kp: KnowledgePoint) => void) => void;
}

/**
 * Three full-screen modules — 讲解 (lecture) / 概念检查 (concept check) /
 * 编程练习 (coding exercise) — switched via ModuleSwitcher's prev/next/
 * expand-to-jump controls, instead of one continuously-scrolling page. This
 * is Part 1 of MAGIC's product: a student never leaves this page or clicks
 * into a separate route to go from learning to doing, they just page
 * between modules within it.
 *
 * `editable`/`onDraftChange` are additive and optional — the real student
 * route (/learn/[kpId]) never passes them, so its rendering is byte-for-byte
 * unchanged. Only app/teach's TeachPreview passes them.
 */
export function KnowledgePointPage({ kp, embedded = false, editable = false, onDraftChange }: KnowledgePointPageProps) {
  const canEdit = editable && !!onDraftChange;

  function renderLectureContent(isActive: boolean) {
    return (
      <>
        {kp.studentLecture.scenes.length > 0 ? (
          <LecturePlayer scenes={kp.studentLecture.scenes} active={isActive} />
        ) : (
          <ExplanationBlocks blocks={kp.explanation} />
        )}
        {kp.visual && <DiagramView config={kp.visual} />}
      </>
    );
  }

  const modules: ModuleDef[] = [
    {
      id: 'lecture',
      label: '讲解',
      content: (isActive) =>
        canEdit ? (
          <div className="h-full w-full overflow-hidden p-6 sm:p-8">
            <ModuleTabs
              fill
              preview={
                <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-6">
                  {renderLectureContent(isActive)}
                </div>
              }
              editor={
                <div className="mx-auto w-full max-w-3xl">
                  <ExplanationBlocksEditor
                    blocks={kp.explanation}
                    onChange={(next) => onDraftChange!((draft) => void (draft.explanation = next))}
                  />
                </div>
              }
            />
          </div>
        ) : (
          <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-6 overflow-y-auto p-6 sm:p-8">
            {renderLectureContent(isActive)}
          </div>
        ),
    },
    ...(kp.conceptCheck.length > 0
      ? [
          {
            id: 'concept-check',
            label: '概念检查',
            content: () =>
              canEdit ? (
                <div className="h-full w-full overflow-hidden p-6 sm:p-8">
                  <ModuleTabs
                    fill
                    preview={
                      <div className="mx-auto flex h-full w-full max-w-2xl flex-col gap-3">
                        <ConceptCheck questions={kp.conceptCheck} />
                      </div>
                    }
                    editor={
                      <div className="mx-auto w-full max-w-2xl">
                        <ConceptCheckEditor
                          questions={kp.conceptCheck}
                          onChange={(next) => onDraftChange!((draft) => void (draft.conceptCheck = next))}
                        />
                      </div>
                    }
                  />
                </div>
              ) : (
                <div className="mx-auto flex h-full w-full max-w-2xl flex-col gap-3 overflow-y-auto p-6 sm:p-8">
                  <ConceptCheck questions={kp.conceptCheck} />
                </div>
              ),
          } satisfies ModuleDef,
        ]
      : []),
    {
      id: 'exercise',
      label: '编程练习',
      content: () => (
        <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-4 overflow-y-auto p-6 sm:p-8">
          {canEdit && (
            <ExerciseEditPanel
              exercise={kp.exercise}
              onChange={(next) => onDraftChange!((draft) => void (draft.exercise = next))}
            />
          )}
          <PyodideRunner exercise={kp.exercise} />
        </div>
      ),
    },
  ];

  return (
    <ModuleSwitcher
      modules={modules}
      eyebrow={embedded ? undefined : kp.module}
      title={embedded ? undefined : kp.title}
      backHref={embedded ? undefined : '/learn'}
      embedded={embedded}
    />
  );
}
