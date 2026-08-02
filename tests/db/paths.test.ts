import { describe, expect, it, afterEach } from 'vitest';
import path from 'path';
import { databasePath } from '@/lib/db';

/**
 * Copying `.env.example` produces `MAGIC_DB_PATH=` — an empty string, which
 * is not nullish. With `??` that empty value was used verbatim as the
 * database path, so documenting the variable would have broken every fresh
 * setup that started from the example file.
 */
afterEach(() => {
  delete process.env.MAGIC_DB_PATH;
});

describe('databasePath', () => {
  it('falls back to the default when the env var is empty or whitespace', () => {
    const fallback = path.join(process.cwd(), 'data', 'magic.db');
    for (const value of ['', '   ']) {
      process.env.MAGIC_DB_PATH = value;
      expect(databasePath()).toBe(fallback);
    }
    delete process.env.MAGIC_DB_PATH;
    expect(databasePath()).toBe(fallback);
  });

  it('honours a real override', () => {
    process.env.MAGIC_DB_PATH = '/tmp/custom.db';
    expect(databasePath()).toBe('/tmp/custom.db');
  });
});
