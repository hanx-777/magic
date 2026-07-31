import Link from 'next/link';
import { listPublishedKnowledgePoints } from '@/lib/kp/store';

export default async function LearnIndexPage() {
  const points = await listPublishedKnowledgePoints();

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6 sm:p-10">
      <h1 className="text-xl font-semibold">知识点</h1>
      {points.length === 0 ? (
        <p className="text-sm text-muted-foreground">还没有发布的知识点。</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {points.map((kp) => (
            <li key={kp.id}>
              <Link
                href={`/learn/${kp.id}`}
                className="block rounded-lg border p-4 transition-colors hover:bg-muted/50"
              >
                <p className="text-xs text-muted-foreground">{kp.module}</p>
                <p className="font-medium">{kp.title}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
