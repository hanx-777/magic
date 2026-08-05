import { backfillLegacyEvidence } from "@/lib/knowledge-tracing/backfill";

const result = backfillLegacyEvidence();
console.log(
  JSON.stringify({
    runId: result.runId,
    eventsCreated: result.eventsCreated,
    unmappedCount: result.unmappedCount,
  }),
);
