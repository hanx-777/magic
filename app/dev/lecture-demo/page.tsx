import { notFound } from 'next/navigation';
import { LecturePlayer } from '@/components/lecture/LecturePlayer';
import { fixtureScenes } from './fixture';

/**
 * Scratch verification route for Phase R1 — not linked from anywhere in the
 * product nav. Confirms LecturePlayer + LectureActionEngine actually animate
 * spotlight/laser/whiteboard actions against a hand-written fixture, before
 * any of it is wired into the real KnowledgePoint schema or generation
 * pipeline. Safe to delete once Phase R2 wires the real thing into /learn.
 *
 * Gated out of production builds — it's a dev-only regression aid, not
 * product surface, and shouldn't be reachable just because someone guesses
 * the URL on a deploy with no configured account session.
 */
export default function LectureDemoPage() {
  if (process.env.NODE_ENV === 'production') notFound();

  return (
    <div className="mx-auto max-w-3xl p-8">
      <h1 className="mb-4 text-lg font-semibold">Lecture demo (Phase R1 fixture)</h1>
      <LecturePlayer scenes={fixtureScenes} />
    </div>
  );
}
