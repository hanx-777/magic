import { SiteHeader } from '@/components/site-header';
import { listKnowledgePointRecords } from '@/lib/kp/store';
import { PointsList } from './client';

export const dynamic = 'force-dynamic';

/**
 * Content-closure entry point (P2): everything the teacher has ever
 * generated, not just what's currently published. Before this page existed,
 * a draft that failed validation or was regenerated over just vanished from
 * view — the only way back to it was remembering the exact URL. This is also
 * the only place `archiveKnowledgePoint`/`restoreKnowledgePoint` (already in
 * lib/kp/store.ts since P0/P1) become reachable from a browser.
 */
export default async function TeachPointsPage() {
  const records = await listKnowledgePointRecords();

  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">知识点列表</span>
      </SiteHeader>
      <PointsList
        initialRecords={records.map((r) => ({
          id: r.id,
          version: r.version,
          status: r.status,
          title: r.title,
          module: r.module,
          difficulty: r.difficulty,
          updatedAt: r.updatedAt,
        }))}
      />
    </>
  );
}
