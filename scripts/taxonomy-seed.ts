import { closeDb, getDb } from "../lib/db";
import { importKnowledgeTaxonomySeed } from "../lib/knowledge/store";

try {
  const db = getDb();
  importKnowledgeTaxonomySeed(db);
  const counts = {
    modules: (
      db.prepare("SELECT COUNT(*) AS c FROM course_modules").get() as {
        c: number;
      }
    ).c,
    concepts: (
      db.prepare("SELECT COUNT(*) AS c FROM knowledge_concepts").get() as {
        c: number;
      }
    ).c,
    errors: (
      db.prepare("SELECT COUNT(*) AS c FROM error_taxonomy").get() as {
        c: number;
      }
    ).c,
  };
  console.log(
    `Knowledge taxonomy seed ready: ${counts.modules} modules, ${counts.concepts} concepts, ${counts.errors} error types.`,
  );
} finally {
  closeDb();
}
