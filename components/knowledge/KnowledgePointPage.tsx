'use client';

import { ExplanationBlocks } from './ExplanationBlocks';
import { DiagramView } from './DiagramView';
import { ConceptCheck } from './ConceptCheck';
import { PyodideRunner } from '@/components/code-judge/PyodideRunner';
import { LecturePlayer } from '@/components/lecture/LecturePlayer';
import type { KnowledgePoint } from '@/lib/kp/types';

/**
 * The one page: explanation → visualization → concept check → coding
 * exercise, in that order, in one continuous scroll. This is the entire
 * point of Part 1 of MAGIC's product — a student never leaves this page or
 * clicks into a separate "quiz" or "exercise" module to go from learning to
 * doing.
 */
export function KnowledgePointPage({ kp }: { kp: KnowledgePoint }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-10 p-6 sm:p-10">
      <header className="flex flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">{kp.module}</p>
        <h1 className="text-2xl font-semibold">{kp.title}</h1>
      </header>

      {kp.studentLecture.scenes.length > 0 ? (
        <LecturePlayer key={kp.id} scenes={kp.studentLecture.scenes} />
      ) : (
        <ExplanationBlocks blocks={kp.explanation} />
      )}

      {kp.visual && <DiagramView config={kp.visual} />}

      {kp.conceptCheck.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">概念检查</h2>
          <ConceptCheck questions={kp.conceptCheck} />
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-muted-foreground">编程练习</h2>
        <PyodideRunner exercise={kp.exercise} />
      </section>
    </div>
  );
}
