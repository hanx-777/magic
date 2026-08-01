import { promises as fs } from 'fs';
import path from 'path';
import { createLogger } from '@/lib/logger';
import { knowledgePointSchema, KP_ID_PATTERN } from './schema';
import type { KnowledgePoint } from './types';

const log = createLogger('KnowledgePointStore');

/**
 * Filesystem-backed knowledge-point storage: `content/knowledge-points/<id>.json`,
 * one file per knowledge point. Chosen over a database for this MVP because
 * publishing IS the content — git-diffable, human-reviewable, and the
 * teacher-publish / student-read paths share one file with no sync step.
 *
 * Known limitation: publishKnowledgePoint() needs a writable filesystem,
 * which a serverless/Vercel deployment does not provide. Reads work
 * anywhere. A database-backed implementation of the same interface is a
 * drop-in replacement if that becomes necessary.
 */
function contentDir(): string {
  return path.join(process.cwd(), 'content', 'knowledge-points');
}

async function readAllFiles(): Promise<string[]> {
  try {
    const entries = await fs.readdir(contentDir());
    return entries.filter((f) => f.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function parseKnowledgePoint(raw: unknown, sourceFile: string): KnowledgePoint | null {
  const result = knowledgePointSchema.safeParse(raw);
  if (!result.success) {
    log.error(`Invalid knowledge point in ${sourceFile}, skipping:`, result.error.message);
    return null;
  }
  return result.data as KnowledgePoint;
}

/** Any status (draft or published) — for the teacher-side workspace. */
export async function getKnowledgePoint(id: string): Promise<KnowledgePoint | null> {
  // `id` reaches here straight from a route param or query string (see
  // app/learn/[kpId]/page.tsx, app/dev/teach-preview-demo/page.tsx) — it is
  // NOT re-validated against knowledgePointSchema first, since this function
  // reads before any schema ever runs. Reject anything that isn't a plain
  // kebab-case slug before it reaches path.join: an id like
  // `../../../etc/passwd` would otherwise resolve outside contentDir().
  if (!KP_ID_PATTERN.test(id)) return null;
  try {
    const raw = await fs.readFile(path.join(contentDir(), `${id}.json`), 'utf-8');
    return parseKnowledgePoint(JSON.parse(raw), `${id}.json`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Published only — for the student-facing list and detail pages. */
export async function getPublishedKnowledgePoint(id: string): Promise<KnowledgePoint | null> {
  const kp = await getKnowledgePoint(id);
  return kp && kp.status === 'published' ? kp : null;
}

/** Published only, ordered by id — for app/learn/page.tsx. */
export async function listPublishedKnowledgePoints(): Promise<KnowledgePoint[]> {
  const files = await readAllFiles();
  const points: KnowledgePoint[] = [];
  for (const file of files) {
    const raw = await fs.readFile(path.join(contentDir(), file), 'utf-8');
    const kp = parseKnowledgePoint(JSON.parse(raw), file);
    if (kp && kp.status === 'published') points.push(kp);
  }
  return points.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Write a knowledge point to content/knowledge-points/<id>.json, always as
 * `status: 'published'` — this store has no separate draft-file concept;
 * the teacher workspace (app/teach) holds an unpublished draft in browser
 * state only, and this is the single write path that makes it real.
 */
export async function publishKnowledgePoint(kp: KnowledgePoint): Promise<void> {
  const published: KnowledgePoint = { ...kp, status: 'published' };
  await fs.mkdir(contentDir(), { recursive: true });
  await fs.writeFile(
    path.join(contentDir(), `${kp.id}.json`),
    JSON.stringify(published, null, 2) + '\n',
    'utf-8',
  );
}
