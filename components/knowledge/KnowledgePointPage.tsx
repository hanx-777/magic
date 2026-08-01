'use client';

import { ExplanationBlocks } from './ExplanationBlocks';
import { DiagramView } from './DiagramView';
import { ConceptCheck } from './ConceptCheck';
import { ModuleSwitcher, type ModuleDef } from './ModuleSwitcher';
import { PyodideRunner } from '@/components/code-judge/PyodideRunner';
import { LecturePlayer } from '@/components/lecture/LecturePlayer';
import type { KnowledgePoint } from '@/lib/kp/types';

/**
 * Three full-screen modules — 讲解 (lecture) / 概念检查 (concept check) /
 * 编程练习 (coding exercise) — switched via ModuleSwitcher's prev/next/
 * expand-to-jump controls, instead of one continuously-scrolling page. This
 * is Part 1 of MAGIC's product: a student never leaves this page or clicks
 * into a separate route to go from learning to doing, they just page
 * between modules within it.
 */
export function KnowledgePointPage({ kp, embedded = false }: { kp: KnowledgePoint; embedded?: boolean }) {
  const modules: ModuleDef[] = [
    {
      id: 'lecture',
      label: '讲解',
      content: (isActive) => (
        <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-6 overflow-y-auto p-6 sm:p-8">
          {kp.studentLecture.scenes.length > 0 ? (
            <LecturePlayer scenes={kp.studentLecture.scenes} active={isActive} />
          ) : (
            <ExplanationBlocks blocks={kp.explanation} />
          )}
          {kp.visual && <DiagramView config={kp.visual} />}
        </div>
      ),
    },
    ...(kp.conceptCheck.length > 0
      ? [
          {
            id: 'concept-check',
            label: '概念检查',
            content: () => (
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
