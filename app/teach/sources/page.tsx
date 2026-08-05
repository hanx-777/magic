import { SourceManager } from "@/components/teach/SourceManager";
import { getDb } from "@/lib/db";
import { listPublishedKnowledgeConcepts } from "@/lib/knowledge/store";
import { getSourceChunks, listSourceRecords } from "@/lib/knowledge-base/store";

export const dynamic = "force-dynamic";

export default function TeachSourcesPage() {
  const db = getDb();
  const concepts = listPublishedKnowledgeConcepts();
  const sources = listSourceRecords(db).map((source) => ({
    ...source,
    chunks: getSourceChunks(db, source.id),
  }));
  return <SourceManager concepts={concepts} initialSources={sources} />;
}
