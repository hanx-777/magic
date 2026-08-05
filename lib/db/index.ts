import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { createLogger } from "@/lib/logger";
import { runMigrations } from "./migrations";
import { importKnowledgeTaxonomySeed } from "@/lib/knowledge/seed-import";
import { importKnowledgeBaseDemoSeed } from "@/lib/knowledge-base/store";
import { ensureLegacyEvidenceBackfilled } from "@/lib/knowledge-tracing/backfill";
import { ensureStudentAccountBindings } from "@/lib/auth/accounts";

const log = createLogger("Db");

/**
 * Process-wide SQLite handle. MAGIC runs as a single long-lived Node process
 * (see Dockerfile — a container with a persistent volume, not a serverless
 * function), which is what makes both an in-process connection and the
 * generation job runner viable. `better-sqlite3` is synchronous by design:
 * for a single-classroom workload the queries are sub-millisecond and the
 * complexity of an async driver buys nothing.
 */
let db: Database.Database | null = null;

export function databasePath(): string {
  // `||` and a trim, not `??`: copying .env.example yields `MAGIC_DB_PATH=`,
  // an empty string, which is not nullish and would otherwise be used as the
  // database path.
  return (
    process.env.MAGIC_DB_PATH?.trim() ||
    path.join(process.cwd(), "data", "magic.db")
  );
}

export function getDb(): Database.Database {
  if (db) return db;

  const file = databasePath();
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  // Built into a local first and only published to the module singleton once
  // migrations succeed. Assigning up front meant a failed migration cached a
  // handle with no schema: the first request showed the real SQL error and
  // every request after it showed "no such table", hiding the actual cause
  // for the rest of the process's life.
  const opened = new Database(file);
  try {
    // WAL lets readers proceed during a write — relevant once students are
    // submitting while the teacher is saving. foreign_keys is off by default
    // in SQLite and has to be enabled per connection. Both must be set
    // outside a transaction, which is why they precede runMigrations.
    opened.pragma("journal_mode = WAL");
    opened.pragma("foreign_keys = ON");

    const applied = runMigrations(opened);
    ensureStudentAccountBindings(opened);
    importKnowledgeTaxonomySeed(opened);
    importKnowledgeBaseDemoSeed(opened);
    ensureLegacyEvidenceBackfilled(opened);
    if (applied > 0) log.info(`Applied ${applied} migration(s) to ${file}`);
  } catch (error) {
    opened.close();
    throw error;
  }

  db = opened;
  return db;
}

/** Tests only — drops the cached handle so the next getDb() reopens. */
export function closeDb(): void {
  db?.close();
  db = null;
}
