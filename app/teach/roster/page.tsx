import { SiteHeader } from '@/components/site-header';
import { listStudents } from '@/lib/students/store';
import { RosterManager } from './client';

export const dynamic = 'force-dynamic';

export default async function RosterPage() {
  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">花名册</span>
      </SiteHeader>
      <RosterManager initialStudents={listStudents()} />
    </>
  );
}
