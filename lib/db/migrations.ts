import type DatabaseType from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: string;
}

/**
 * Ordered, append-only schema history. Never edit a shipped migration —
 * add a new one. `version` must be contiguous starting at 1; runMigrations
 * asserts that, so a bad merge that duplicates or skips a number fails
 * loudly at startup instead of silently leaving the schema half-applied.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'knowledge_points',
    up: `
      CREATE TABLE knowledge_points (
        id          TEXT PRIMARY KEY,
        version     INTEGER NOT NULL,
        status      TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
        title       TEXT NOT NULL,
        module      TEXT NOT NULL,
        difficulty  INTEGER NOT NULL,
        doc         TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      CREATE INDEX idx_kp_status ON knowledge_points(status);

      CREATE TABLE knowledge_point_versions (
        kp_id       TEXT NOT NULL,
        version     INTEGER NOT NULL,
        doc         TEXT NOT NULL,
        note        TEXT,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (kp_id, version)
      );
    `,
  },
];

/**
 * Applies every migration newer than the database's current user_version,
 * each inside its own transaction. `user_version` is a SQLite pragma stored
 * in the file header, so the schema version travels with the database file
 * rather than needing a bookkeeping table of its own.
 */
export function runMigrations(db: DatabaseType.Database): number {
  MIGRATIONS.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(
        `Migration list is not contiguous: expected version ${i + 1} at index ${i}, got ${m.version} (${m.name})`,
      );
    }
  });

  const current = db.pragma('user_version', { simple: true }) as number;
  const pending = MIGRATIONS.filter((m) => m.version > current);

  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.up);
      // Pragmas can't be parameterized; version is a validated integer from
      // the literal list above, never external input.
      db.pragma(`user_version = ${migration.version}`);
    })();
  }

  return pending.length;
}
