import { LecturePlayer } from '@/components/lecture/LecturePlayer';
import { fixtureScenes } from './fixture';

/**
 * Scratch verification route for Phase R1 — not linked from anywhere in the
 * product nav. Confirms LecturePlayer + LectureActionEngine actually animate
 * spotlight/laser/whiteboard actions against a hand-written fixture, before
 * any of it is wired into the real KnowledgePoint schema or generation
 * pipeline. Safe to delete once Phase R2 wires the real thing into /learn.
 */
export default function LectureDemoPage() {
  return (
    <div className="mx-auto max-w-3xl p-8">
      <h1 className="mb-4 text-lg font-semibold">Lecture demo (Phase R1 fixture)</h1>
      <LecturePlayer scenes={fixtureScenes} />
    </div>
  );
}
