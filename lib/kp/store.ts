import { promises as fs } from "fs";
import path from "path";
import { createLogger } from "@/lib/logger";
import { databasePath, getDb } from "@/lib/db";
import { knowledgePointSchema, KP_ID_PATTERN } from "./schema";
import type { KnowledgePoint } from "./types";
import {
  syncKnowledgePointTaxonomyMappings,
  validateKnowledgePointTaxonomyForWrite,
} from "@/lib/knowledge/kp-sync";

const log = createLogger("KnowledgePointStore");

/**
 * SQLite-backed knowledge-point storage (`data/magic.db`).
 *
 * This replaced a filesystem store (`content/knowledge-points/<id>.json`,
 * one file per point) whose write path needed a writable filesystem that a
 * serverless deployment does not provide, and which had no way to express
 * versioning, optimistic locking, or "this id already exists" — publishing
 * was a bare `writeFile`, so regenerating the same topic silently destroyed
 * the published copy students were reading.
 *
 * `content/knowledge-points/*.json` is still meaningful, but its role
 * changed: it is now a **seed source** seeded into the database on first
 * use, and an **export target** (see exportToContentDir) so content stays
 * git-diffable and reviewable. The database is the source of truth.
 */

/** A row's product-level lifecycle. `archived` is a soft delete; it has no
 * counterpart in KnowledgePoint['status'] because an archived point is not
 * addressable content. */
export type KnowledgePointStatus = "draft" | "published" | "archived";

/** Full row, for the teacher-side list where version/status/timestamps matter. */
export interface KnowledgePointRecord {
  id: string;
  version: number;
  status: KnowledgePointStatus;
  title: string;
  module: string;
  difficulty: number;
  createdAt: number;
  updatedAt: number;
  kp: KnowledgePoint;
}

/** Thrown by createKnowledgePoint when the id is taken. Callers map this to HTTP 409. */
export class KnowledgePointExistsError extends Error {
  constructor(public readonly id: string) {
    super(`Knowledge point "${id}" already exists`);
    this.name = "KnowledgePointExistsError";
  }
}

/** Thrown by updateKnowledgePoint when the caller's expectedVersion is stale. Maps to HTTP 409. */
export class VersionConflictError extends Error {
  constructor(
    public readonly id: string,
    public readonly expected: number,
    public readonly actual: number,
  ) {
    super(
      `Knowledge point "${id}" was modified: expected version ${expected}, found ${actual}`,
    );
    this.name = "VersionConflictError";
  }
}

export class KnowledgePointNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`Knowledge point "${id}" not found`);
    this.name = "KnowledgePointNotFoundError";
  }
}

interface Row {
  id: string;
  version: number;
  status: KnowledgePointStatus;
  title: string;
  module: string;
  difficulty: number;
  doc: string;
  created_at: number;
  updated_at: number;
}

function contentDir(): string {
  // See databasePath(): an empty env var from a copied .env.example must fall
  // through to the default, which `??` would not do.
  return (
    process.env.MAGIC_CONTENT_DIR?.trim() ||
    path.join(process.cwd(), "content", "knowledge-points")
  );
}

function parseKnowledgePoint(
  raw: unknown,
  source: string,
): KnowledgePoint | null {
  const result = knowledgePointSchema.safeParse(raw);
  if (!result.success) {
    log.error(
      `Invalid knowledge point in ${source}, skipping:`,
      result.error.message,
    );
    return null;
  }
  return result.data as KnowledgePoint;
}

function rowToRecord(row: Row): KnowledgePointRecord | null {
  // JSON.parse sits outside parseKnowledgePoint's error handling, so an
  // unparseable `doc` cell used to take down the entire teacher list rather
  // than skipping the one bad row — the opposite of the graceful degradation
  // the schema check right below it provides.
  let doc: unknown;
  try {
    doc = JSON.parse(row.doc);
  } catch (error) {
    log.error(
      `Corrupt document for knowledge point ${row.id}, skipping:`,
      error,
    );
    return null;
  }
  const kp = parseKnowledgePoint(doc, `db:${row.id}`);
  if (!kp) return null;
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    title: row.title,
    module: row.module,
    difficulty: row.difficulty,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    kp,
  };
}

/**
 * Imports any `content/knowledge-points/*.json` whose id is not yet in the
 * database. Runs once per process, before the first read or write.
 *
 * Deliberately insert-only: it never updates an existing row. Once a point
 * lives in the database that copy is authoritative, so a stale JSON file
 * left in the repo can't silently revert a teacher's edits on the next
 * restart.
 */
// The in-flight seed, keyed by database path. Caching the PROMISE rather
// than a boolean is load-bearing: the previous version set a flag before its
// first `await`, so a concurrent request returned from ensureSeeded()
// immediately and queried a table that was still empty. The failure mode was
// a whole class opening /learn at once after a restart and seeing an empty
// course list with no error.
let seeding: { path: string; promise: Promise<void> } | null = null;

/** Exported for callers that query the tables directly (see lib/progress/analytics.ts). */
export function ensureKnowledgePointsSeeded(): Promise<void> {
  return ensureSeeded();
}

function ensureSeeded(): Promise<void> {
  const dbPath = databasePath();
  if (seeding?.path === dbPath) return seeding.promise;

  const promise = doSeed().catch((error) => {
    // Let the next caller retry rather than leaving the process wedged on a
    // half-finished seed forever.
    if (seeding?.path === dbPath) seeding = null;
    throw error;
  });
  seeding = { path: dbPath, promise };
  return promise;
}

async function doSeed(): Promise<void> {
  const db = getDb();
  let files: string[];
  try {
    files = (await fs.readdir(contentDir())).filter((f) => f.endsWith(".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }

  const exists = db.prepare("SELECT 1 FROM knowledge_points WHERE id = ?");
  let imported = 0;

  for (const file of files) {
    // Per-file, because JSON.parse throws OUTSIDE parseKnowledgePoint's own
    // error handling: one stray comma in one content file used to abort the
    // whole loop, and since the flag was already set, that process stayed
    // half-seeded for good. A bad file is now skipped and reported.
    try {
      const raw = await fs.readFile(path.join(contentDir(), file), "utf-8");
      const kp = parseKnowledgePoint(JSON.parse(raw), file);
      if (!kp) continue;
      if (exists.get(kp.id)) continue;
      insertRow(kp, kp.status === "published" ? "published" : "draft", {
        isContentSeed: true,
      });
      imported++;
    } catch (error) {
      log.error(`Failed to seed ${file}, skipping:`, error);
    }
  }

  if (imported > 0)
    log.info(`Seeded ${imported} knowledge point(s) from ${contentDir()}`);
}

function insertRow(
  kp: KnowledgePoint,
  status: KnowledgePointStatus,
  options: { isContentSeed?: boolean } = {},
): void {
  const db = getDb();
  const now = Date.now();
  db.transaction(() => {
    validateKnowledgePointTaxonomyForWrite({
      db,
      kp,
      status,
      previous: null,
      isContentSeed: options.isContentSeed,
    });
    db.prepare(
      `INSERT INTO knowledge_points
         (id, version, status, title, module, difficulty, doc, created_at, updated_at)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      kp.id,
      status,
      kp.title,
      kp.module,
      kp.difficulty,
      JSON.stringify(kp),
      now,
      now,
    );
    syncKnowledgePointTaxonomyMappings(db, kp);
  })();
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Any addressable status (draft or published) — for the teacher-side
 * workspace. Returns null for archived points: an archived point is
 * soft-deleted and must behave as if it is gone.
 */
export async function getKnowledgePoint(
  id: string,
): Promise<KnowledgePoint | null> {
  // `id` reaches here straight from a route param or query string and is NOT
  // validated by knowledgePointSchema first, since this read happens before
  // any schema runs. It no longer builds a filesystem path, but keeping the
  // format check means a malformed id fails fast and identically everywhere.
  if (!KP_ID_PATTERN.test(id)) return null;
  await ensureSeeded();
  const row = getDb()
    .prepare(
      `SELECT * FROM knowledge_points WHERE id = ? AND status != 'archived'`,
    )
    .get(id) as Row | undefined;
  if (!row) return null;
  const record = rowToRecord(row);
  return record
    ? { ...record.kp, status: row.status as KnowledgePoint["status"] }
    : null;
}

/**
 * Same addressability as getKnowledgePoint, but with `version` — the P2
 * re-edit flow (/teach?editId=) needs the version to send back as
 * `expectedVersion` on the eventual updateKnowledgePoint call, which the
 * plain KnowledgePoint document does not carry.
 */
export async function getKnowledgePointRecord(
  id: string,
): Promise<KnowledgePointRecord | null> {
  if (!KP_ID_PATTERN.test(id)) return null;
  await ensureSeeded();
  const row = getDb()
    .prepare(
      `SELECT * FROM knowledge_points WHERE id = ? AND status != 'archived'`,
    )
    .get(id) as Row | undefined;
  return row ? rowToRecord(row) : null;
}

/** Published only — for the student-facing list and detail pages. */
export async function getPublishedKnowledgePoint(
  id: string,
): Promise<KnowledgePoint | null> {
  const kp = await getKnowledgePoint(id);
  return kp && kp.status === "published" ? kp : null;
}

/** Published only, ordered by id — for app/learn/page.tsx. */
export async function listPublishedKnowledgePoints(): Promise<
  KnowledgePoint[]
> {
  await ensureSeeded();
  const rows = getDb()
    .prepare(
      `SELECT * FROM knowledge_points WHERE status = 'published' ORDER BY id`,
    )
    .all() as Row[];
  return rows
    .map(rowToRecord)
    .filter((r): r is KnowledgePointRecord => r !== null)
    .map((r) => ({ ...r.kp, status: "published" as const }));
}

/** Every row including archived, newest-updated first — for the teacher-side list. */
export async function listKnowledgePointRecords(): Promise<
  KnowledgePointRecord[]
> {
  await ensureSeeded();
  const rows = getDb()
    .prepare("SELECT * FROM knowledge_points ORDER BY updated_at DESC")
    .all() as Row[];
  return rows
    .map(rowToRecord)
    .filter((r): r is KnowledgePointRecord => r !== null);
}

/** Row metadata without parsing the document — for cheap existence/version checks. */
export async function getKnowledgePointMeta(id: string): Promise<{
  id: string;
  version: number;
  status: KnowledgePointStatus;
} | null> {
  if (!KP_ID_PATTERN.test(id)) return null;
  await ensureSeeded();
  const row = getDb()
    .prepare("SELECT id, version, status FROM knowledge_points WHERE id = ?")
    .get(id) as
    | { id: string; version: number; status: KnowledgePointStatus }
    | undefined;
  return row ?? null;
}

/** True if the id is taken by any row, archived included — archived ids stay reserved. */
export async function knowledgePointExists(id: string): Promise<boolean> {
  return (await getKnowledgePointMeta(id)) !== null;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Creates a new knowledge point at version 1. Throws
 * KnowledgePointExistsError if the id is taken — this is an INSERT, never an
 * upsert, which is what makes the old silent-overwrite bug unrepresentable:
 * a caller that wants to replace existing content has to say so by calling
 * updateKnowledgePoint with the current version.
 */
export async function createKnowledgePoint(
  kp: KnowledgePoint,
  status: "draft" | "published" = "draft",
): Promise<KnowledgePointRecord> {
  await ensureSeeded();

  const doc: KnowledgePoint = {
    ...kp,
    status: status === "published" ? "published" : "draft",
  };
  try {
    insertRow(doc, status);
  } catch (error) {
    // The primary key is the authority, not a preceding existence check —
    // a check-then-insert has an await between the two and lets a concurrent
    // create through, leaking a raw SQLite error instead of the 409 this
    // function's contract promises.
    if (isPrimaryKeyViolation(error))
      throw new KnowledgePointExistsError(kp.id);
    throw error;
  }
  return requireRecord(kp.id);
}

function isPrimaryKeyViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string" &&
    (error as { code: string }).code.startsWith("SQLITE_CONSTRAINT_PRIMARYKEY")
  );
}

/**
 * Updates an existing point under an optimistic lock, bumping `version` and
 * snapshotting the *previous* document into knowledge_point_versions so a
 * bad edit can be rolled back.
 *
 * `expectedVersion` is the version the caller last read. A mismatch means
 * someone else saved in between, and we reject rather than guess: two
 * teachers editing one point at classroom scale should be told, not
 * silently merged.
 */
export async function updateKnowledgePoint(
  kp: KnowledgePoint,
  expectedVersion: number,
  options: { status?: KnowledgePointStatus; note?: string } = {},
): Promise<KnowledgePointRecord> {
  await ensureSeeded();
  const db = getDb();

  db.transaction(() => {
    const current = db
      .prepare("SELECT * FROM knowledge_points WHERE id = ?")
      .get(kp.id) as Row | undefined;
    if (!current) throw new KnowledgePointNotFoundError(kp.id);
    if (current.version !== expectedVersion) {
      throw new VersionConflictError(kp.id, expectedVersion, current.version);
    }
    // Defense in depth, independent of whether the version numbers happen to
    // line up: archiveKnowledgePoint now bumps version on every real archive,
    // so a stale expectedVersion from before an archive already fails the
    // check above. This catches it even if some future code path made an
    // archived point's editor reachable again without a version bump —
    // 'archived' must only ever be undone by restoreKnowledgePoint, never by
    // a plain update sneaking a status back to 'published'.
    if (current.status === "archived") {
      throw new VersionConflictError(kp.id, expectedVersion, current.version);
    }

    // Snapshot the version being replaced, not the incoming one — the
    // history is "what it used to be", so rollback has something to go to.
    db.prepare(
      `INSERT OR REPLACE INTO knowledge_point_versions (kp_id, version, doc, note, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      kp.id,
      current.version,
      current.doc,
      options.note ?? null,
      Date.now(),
    );

    const nextStatus = options.status ?? current.status;
    const previous = parseKnowledgePoint(
      JSON.parse(current.doc),
      `db:${kp.id}`,
    );
    validateKnowledgePointTaxonomyForWrite({
      db,
      kp,
      status: nextStatus,
      previous,
    });
    const doc: KnowledgePoint = {
      ...kp,
      status: nextStatus === "published" ? "published" : "draft",
    };
    db.prepare(
      `UPDATE knowledge_points
          SET version = version + 1, status = ?, title = ?, module = ?, difficulty = ?,
              doc = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      nextStatus,
      doc.title,
      doc.module,
      doc.difficulty,
      JSON.stringify(doc),
      Date.now(),
      kp.id,
    );
    syncKnowledgePointTaxonomyMappings(db, doc);
  })();

  return requireRecord(kp.id);
}

/**
 * Soft delete: hides the point from students and from getKnowledgePoint,
 * while keeping the row (and any student submissions referencing it).
 *
 * Bumps `version` like every other real mutation (updateKnowledgePoint,
 * publishKnowledgePoint) — without this, a teacher with a stale
 * expectedVersion from before the archive could republish right over it via
 * updateKnowledgePoint, since the optimistic lock would see a version that
 * still matched. The lock only protects a mutation if every mutation
 * participates in it.
 */
export async function archiveKnowledgePoint(id: string): Promise<void> {
  await ensureSeeded();
  const result = getDb()
    .prepare(
      `UPDATE knowledge_points SET status = 'archived', version = version + 1, updated_at = ?
        WHERE id = ? AND status != 'archived'`,
    )
    .run(Date.now(), id);
  if (result.changes === 0) throw new KnowledgePointNotFoundError(id);
}

/**
 * Undo archiveKnowledgePoint, returning the point to draft for re-review.
 *
 * Scoped to archived rows on purpose. Without the status guard this silently
 * demoted a *published* point to draft, which removes it from /learn for the
 * whole class with no error raised anywhere. Bumps `version` for the same
 * reason archiveKnowledgePoint does.
 */
export async function restoreKnowledgePoint(id: string): Promise<void> {
  await ensureSeeded();
  const result = getDb()
    .prepare(
      `UPDATE knowledge_points SET status = 'draft', version = version + 1, updated_at = ?
        WHERE id = ? AND status = 'archived'`,
    )
    .run(Date.now(), id);
  if (result.changes === 0) throw new KnowledgePointNotFoundError(id);
}

/** Version history for a point, newest first. */
export async function listKnowledgePointVersions(
  id: string,
): Promise<Array<{ version: number; note: string | null; createdAt: number }>> {
  await ensureSeeded();
  return getDb()
    .prepare(
      "SELECT version, note, created_at AS createdAt FROM knowledge_point_versions WHERE kp_id = ? ORDER BY version DESC",
    )
    .all(id) as Array<{
    version: number;
    note: string | null;
    createdAt: number;
  }>;
}

/** A historical document, for preview-before-rollback. */
export async function getKnowledgePointVersion(
  id: string,
  version: number,
): Promise<KnowledgePoint | null> {
  await ensureSeeded();
  const row = getDb()
    .prepare(
      "SELECT doc FROM knowledge_point_versions WHERE kp_id = ? AND version = ?",
    )
    .get(id, version) as { doc: string } | undefined;
  if (!row) return null;
  return parseKnowledgePoint(JSON.parse(row.doc), `db:${id}@v${version}`);
}

/**
 * Version-less upsert. As of P2, /api/kp/publish no longer calls this — it
 * calls createKnowledgePoint (first publish) or updateKnowledgePoint with an
 * expectedVersion (re-edit) so an overwrite is always explicit and
 * conflict-checked. Kept as a lower-level primitive for tests/scripts that
 * want "just make this id have this content" without a version dance.
 */
export async function publishKnowledgePoint(kp: KnowledgePoint): Promise<void> {
  await ensureSeeded();
  const db = getDb();
  const doc: KnowledgePoint = { ...kp, status: "published" };
  const now = Date.now();

  // One transaction, no awaits inside. Reading the version and then writing
  // in a separate call left a real interleaving point: two teachers hitting
  // 发布 at once both read the same version, and the loser got a raw SQLite
  // error or a spurious conflict out of a function whose whole contract is
  // "upsert" — the one thing it must not do is fail.
  db.transaction(() => {
    const current = db
      .prepare("SELECT version, doc FROM knowledge_points WHERE id = ?")
      .get(kp.id) as { version: number; doc: string } | undefined;

    if (!current) {
      insertRow(doc, "published");
      return;
    }
    const previous = parseKnowledgePoint(
      JSON.parse(current.doc),
      `db:${kp.id}`,
    );
    validateKnowledgePointTaxonomyForWrite({
      db,
      kp: doc,
      status: "published",
      previous,
    });

    db.prepare(
      `INSERT OR REPLACE INTO knowledge_point_versions (kp_id, version, doc, note, created_at)
       VALUES (?, ?, ?, NULL, ?)`,
    ).run(kp.id, current.version, current.doc, now);

    db.prepare(
      `UPDATE knowledge_points
          SET version = version + 1, status = 'published', title = ?, module = ?,
      difficulty = ?, doc = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      doc.title,
      doc.module,
      doc.difficulty,
      JSON.stringify(doc),
      now,
      kp.id,
    );
    syncKnowledgePointTaxonomyMappings(db, doc);
  })();
}

async function requireRecord(id: string): Promise<KnowledgePointRecord> {
  const row = getDb()
    .prepare("SELECT * FROM knowledge_points WHERE id = ?")
    .get(id) as Row | undefined;
  const record = row ? rowToRecord(row) : null;
  if (!record) throw new KnowledgePointNotFoundError(id);
  return record;
}

/**
 * Writes every non-archived point back to content/knowledge-points/*.json.
 * The database is authoritative; this exists so content remains reviewable
 * in git and portable out of the deployment.
 */
export async function exportToContentDir(): Promise<number> {
  const records = await listKnowledgePointRecords();
  const live = records.filter((r) => r.status !== "archived");
  await fs.mkdir(contentDir(), { recursive: true });
  for (const record of live) {
    await fs.writeFile(
      path.join(contentDir(), `${record.id}.json`),
      JSON.stringify(record.kp, null, 2) + "\n",
      "utf-8",
    );
  }
  return live.length;
}
