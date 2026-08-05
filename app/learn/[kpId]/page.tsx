import { notFound, redirect } from "next/navigation";
import { getPublishedKnowledgePoint } from "@/lib/kp/store";
import { KnowledgePointPage } from "@/components/knowledge/KnowledgePointPage";
import { getSession } from "@/lib/auth/server";

export default async function LearnKnowledgePointPage({
  params,
}: {
  params: Promise<{ kpId: string }>;
}) {
  if (!(await getSession())) redirect("/enter");
  const { kpId } = await params;
  const kp = await getPublishedKnowledgePoint(kpId);
  if (!kp) notFound();

  // trackProgress only here: this is the one route a real student works
  // through, so it is the only one whose activity belongs in the class
  // records. The teacher preview renders the same component without it.
  return <KnowledgePointPage kp={kp} trackProgress />;
}
