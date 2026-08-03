import Link from "next/link";
import { notFound } from "next/navigation";
import { Streamdown } from "streamdown";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth/server";
import { getExplainRequest, listTurns } from "@/lib/explain/store";
import {
  getStudioSession,
  listLearningEvents,
  toPublicStudioSession,
} from "@/lib/explain/studio-store";
import { StudioWorkspace } from "@/components/explain/StudioWorkspace";

export const dynamic = "force-dynamic";

/** A saved question, re-readable later. Own questions only. */
export default async function AskDetailPage({
  params,
}: {
  params: Promise<{ askId: string }>;
}) {
  const { askId } = await params;
  const session = await getSession();
  const studio = getStudioSession(askId);
  if (studio) {
    if (session?.role !== "student" || studio.studentId !== session.sub)
      notFound();
    const events = listLearningEvents(studio.id);
    return (
      <>
        <SiteHeader>
          <span className="text-sm text-muted-foreground">交互式讲题</span>
        </SiteHeader>
        <StudioWorkspace
          initialSession={toPublicStudioSession(studio, events)}
          initialEvents={events}
          initialTurns={listTurns(studio.id)}
          solutionEnabled={process.env.EXPLAIN_ALLOW_SOLUTION !== "false"}
        />
      </>
    );
  }
  const record = getExplainRequest(askId);

  // 404 rather than 403 when it belongs to another student — never leak that
  // the id exists.
  if (
    !record ||
    session?.role !== "student" ||
    record.studentId !== session.sub
  )
    notFound();

  const turns = listTurns(record.id);

  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">习题讲解</span>
      </SiteHeader>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 sm:p-10">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {new Date(record.createdAt).toLocaleString("zh-CN")}
            </p>
            <h1 className="mt-1 whitespace-pre-wrap text-base font-medium">
              {record.question}
            </h1>
          </div>
          <Link href="/learn/ask">
            <Button variant="outline" size="sm">
              再问一道
            </Button>
          </Link>
        </div>

        {record.myAttempt && (
          <div className="rounded-xl border p-4">
            <p className="text-xs font-medium text-muted-foreground">
              我当时的思路
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm">
              {record.myAttempt}
            </p>
          </div>
        )}

        {turns.length === 0 && (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            这次提问没有得到讲解（可能当时模型调用失败了）。
          </p>
        )}

        {turns.map((t) => (
          <div key={t.id} className="flex flex-col gap-2 rounded-xl border p-5">
            <Badge variant="secondary" className="w-fit">
              {t.kind === "explain"
                ? "思路讲解"
                : t.kind === "solution"
                  ? "完整解答"
                  : "追问"}
            </Badge>
            {t.ask && <p className="text-sm font-medium">追问：{t.ask}</p>}
            <TurnBody kind={t.kind} payload={t.payload} />
          </div>
        ))}
      </div>
    </>
  );
}

function TurnBody({ kind, payload }: { kind: string; payload: unknown }) {
  const p = (payload ?? {}) as Record<string, unknown>;

  if (kind === "explain") {
    const steps = Array.isArray(p.steps)
      ? (p.steps as Array<{ title: string; detail: string }>)
      : [];
    return (
      <div className="flex flex-col gap-2 text-sm">
        {typeof p.restate === "string" && <p>{p.restate}</p>}
        {typeof p.approach === "string" && p.approach && (
          <p className="text-muted-foreground">{p.approach}</p>
        )}
        {steps.map((s, i) => (
          <div key={i} className="rounded-lg bg-muted/40 p-3">
            <p className="font-medium">{s.title}</p>
            <p className="mt-0.5 text-muted-foreground">{s.detail}</p>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {typeof p.solution === "string" && (
        <div className="kp-markdown text-sm">
          <Streamdown>{p.solution}</Streamdown>
        </div>
      )}
      {typeof p.answer === "string" && p.answer && (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          <span className="font-medium">最终答案：</span>
          {p.answer}
        </p>
      )}
    </div>
  );
}
