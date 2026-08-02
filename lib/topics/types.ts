/**
 * Types and constants shared between the server store and client components.
 *
 * Kept separate from `store.ts` on purpose: that module imports `lib/db`,
 * which pulls the native `better-sqlite3` addon into whatever bundle
 * references it. A client component importing even one *value* from the
 * store (a constant, say) drags the whole database driver into the browser
 * bundle and fails the build — `import type` is erased, but a value import
 * is not.
 */

export type TopicRequestStatus =
  | 'open'
  | 'planned'
  | 'generating'
  | 'published'
  | 'declined'
  | 'merged';

export interface TopicRequest {
  id: string;
  topicKey: string;
  topic: string;
  status: TopicRequestStatus;
  kpId: string | null;
  mergedInto: string | null;
  declineNote: string | null;
  voteCount: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * Generation runs in the teacher's browser tab, so a closed tab strands a row
 * in `generating`. Past this age the queue shows it as possibly interrupted
 * and offers to put it back. No background job.
 */
export const GENERATING_STALE_MS = 15 * 60 * 1000;

export function isStaleGenerating(r: Pick<TopicRequest, 'status' | 'updatedAt'>): boolean {
  return r.status === 'generating' && Date.now() - r.updatedAt > GENERATING_STALE_MS;
}
