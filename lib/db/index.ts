import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { createLogger } from '@/lib/logger';
import { runMigrations } from './migrations';

const log = createLogger('Db');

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
  return process.env.MAGIC_DB_PATH ?? path.join(process.cwd(), 'data', 'magic.db');
}

export function getDb(): Database.Database {
  if (db) return db;

  const file = databasePath();
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  db = new Database(file);
  // WAL lets readers proceed during a write — relevant once students are
  // submitting while the teacher is saving. foreign_keys is off by default
  // in SQLite and has to be enabled per connection.
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const applied = runMigrations(db);
  if (applied > 0) log.info(`Applied ${applied} migration(s) to ${file}`);

  return db;
}

/** Tests only — drops the cached handle so the next getDb() reopens. */
export function closeDb(): void {
  db?.close();
  db = null;
}
