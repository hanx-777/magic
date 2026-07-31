import { notFound } from 'next/navigation';
import { getPublishedKnowledgePoint } from '@/lib/kp/store';
import { KnowledgePointPage } from '@/components/knowledge/KnowledgePointPage';

export default async function LearnKnowledgePointPage({
  params,
}: {
  params: Promise<{ kpId: string }>;
}) {
  const { kpId } = await params;
  const kp = await getPublishedKnowledgePoint(kpId);
  if (!kp) notFound();

  return <KnowledgePointPage kp={kp} />;
}
