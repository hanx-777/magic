"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { produce } from "immer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TeachPreview } from "@/components/teach/TeachPreview";
import { SiteHeader } from "@/components/site-header";
import { getModelRequestHeaders } from "@/lib/client/model-headers";
import { knowledgePointSchema } from "@/lib/kp/schema";
import { TTS_PROVIDERS } from "@/lib/audio/constants";
import type { TTSProviderId } from "@/lib/audio/types";
import { useSettingsStore } from "@/lib/store/settings";
import type { KnowledgePoint } from "@/lib/kp/types";
import type { KnowledgeConcept } from "@/lib/knowledge/types";
import {
  assessKnowledgePointTaxonomy,
  validateAssessmentTags,
} from "@/lib/knowledge/validation";

type Phase = "input" | "generating" | "preview" | "publishing" | "published";
type GenerationStage = "kp-author" | "lecture-decks" | "done";
type RecentKnowledgePoint = {
  id: string;
  title: string;
  status: string;
  updatedAt: number;
};
type RecentTask = {
  id: string;
  topic: string;
  status: string;
  stage: GenerationStage;
  updatedAt: number;
};

const STAGE_LABEL: Record<GenerationStage, string> = {
  "kp-author": "正在生成讲解结构…",
  "lecture-decks": "正在生成讲解演示（幻灯片）…",
  done: "完成",
};

const POLL_INTERVAL_MS = 2000;

export function initialTeachTopicValue(
  initialTopic?: string,
  draftTitle?: string,
): string {
  return initialTopic ?? draftTitle ?? "";
}

interface InitialTeachWorkspaceInput {
  initialTopic?: string;
  initialDraft?: KnowledgePoint;
  initialVersion?: number;
  initialTaskId?: string;
}

export interface TeachWorkspaceState {
  phase: Phase;
  topic: string;
  module: string;
  error: string | null;
  note: string | null;
  draft: KnowledgePoint | null;
  version: number | undefined;
  genStage: GenerationStage | null;
  taskId: string | null;
}

export function createInitialTeachWorkspaceState({
  initialTopic,
  initialDraft,
  initialVersion,
  initialTaskId,
}: InitialTeachWorkspaceInput): TeachWorkspaceState {
  return {
    phase: initialDraft ? "preview" : initialTaskId ? "generating" : "input",
    topic: initialTeachTopicValue(initialTopic, initialDraft?.title),
    module: "",
    error: null,
    note: null,
    draft: initialDraft ?? null,
    version: initialVersion,
    genStage: initialTaskId ? "kp-author" : null,
    taskId: initialTaskId ?? null,
  };
}

export function emptyTeachWorkspaceState(
  _previous?: Partial<TeachWorkspaceState>,
): TeachWorkspaceState {
  return {
    phase: "input",
    topic: "",
    module: "",
    error: null,
    note: null,
    draft: null,
    version: undefined,
    genStage: null,
    taskId: null,
  };
}

export function buildTeachTaskUrl(taskId: string, requestId?: string): string {
  const params = new URLSearchParams();
  if (requestId) params.set("requestId", requestId);
  params.set("taskId", taskId);
  return `/teach?${params.toString()}`;
}

export function taxonomyPublishValidationMessage(
  draft: KnowledgePoint | null,
  version?: number,
): string | null {
  if (!draft) return null;
  const mapping = assessKnowledgePointTaxonomy(draft);
  const hasStartedTaxonomy =
    (draft.conceptIds ?? []).length > 0 ||
    draft.conceptCheck.some(
      (question) => (question.assessmentTags ?? []).length > 0,
    ) ||
    (draft.exercise.assessmentTags ?? []).length > 0;
  if (!mapping.isFullyMapped && (version === undefined || hasStartedTaxonomy)) {
    return `知识体系未完整映射：${mapping.missing.join("、")}`;
  }
  for (const question of draft.conceptCheck) {
    const result = validateAssessmentTags(question.assessmentTags ?? []);
    if (!result.success) return `概念题 ${question.id}：${result.error}`;
  }
  const exercise = validateAssessmentTags(draft.exercise.assessmentTags ?? []);
  if (!exercise.success) return `编程练习：${exercise.error}`;
  return null;
}

/**
 * Teacher-side authoring workspace — a single teaching-assistant AI (no
 * multi-agent classroom roster) generates a knowledge-point draft from a
 * topic, the teacher previews exactly what the student page will render
 * (the same KnowledgePointPage component, not a re-creation of it), and
 * confirms to publish. Publishing writes the same file
 * app/learn/[kpId]/page.tsx reads — the two parts of the product are one
 * pipe, not two islands.
 */
export interface TeachWorkspaceProps {
  /**
   * Prefilled topic, resolved server-side from a `?requestId=` point-request.
   * Passing the id rather than the topic text keeps the prefill authoritative
   * (a student cannot craft a URL that puts arbitrary text in the teacher's
   * form) and sidesteps encoding Chinese in a query string.
   */
  initialTopic?: string;
  /** Set when this session came from the point-request queue; resolves it on publish. */
  requestId?: string;
  /**
   * Resolved server-side from `?editId=` (see app/teach/points) — re-opens an
   * existing draft/published point for editing instead of generating a new
   * one. Paired with `initialVersion` so the eventual publish call can send
   * `expectedVersion` and go through updateKnowledgePoint's optimistic lock
   * rather than createKnowledgePoint, which would 409 on the id it already
   * owns.
   */
  initialDraft?: KnowledgePoint;
  initialVersion?: number;
  /**
   * Resolved server-side from `?taskId=` — resumes watching a generation
   * task that was already running before a refresh (or a link shared while
   * it was in progress). The task itself runs server-side regardless of
   * whether anyone is watching; this only restores the client-side poll.
   */
  initialTaskId?: string;
  pendingRequestCount?: number;
  recentQuestionCount?: number;
  recentKnowledgePoints?: RecentKnowledgePoint[];
  recentTasks?: RecentTask[];
  taxonomyCatalog?: KnowledgeConcept[];
}

export function TeachWorkspace({
  initialTopic,
  requestId,
  initialDraft,
  initialVersion,
  initialTaskId,
  pendingRequestCount = 0,
  recentQuestionCount = 0,
  recentKnowledgePoints = [],
  recentTasks = [],
  taxonomyCatalog = [],
}: TeachWorkspaceProps) {
  const router = useRouter();
  const ttsProviderId = useSettingsStore((state) => state.ttsProviderId);
  const ttsProvidersConfig = useSettingsStore(
    (state) => state.ttsProvidersConfig,
  );
  const initialState = createInitialTeachWorkspaceState({
    initialTopic,
    initialDraft,
    initialVersion,
    initialTaskId,
  });
  const [phase, setPhase] = useState<Phase>(initialState.phase);
  const [topic, setTopic] = useState(initialState.topic);
  const [module, setModule] = useState(initialState.module);
  const [error, setError] = useState<string | null>(initialState.error);
  const [note, setNote] = useState<string | null>(initialState.note);
  const [draft, setDraft] = useState<KnowledgePoint | null>(initialState.draft);
  // undefined = this draft has never been published (createKnowledgePoint);
  // a number = re-editing that exact version (updateKnowledgePoint's lock).
  const [version, setVersion] = useState<number | undefined>(
    initialState.version,
  );
  const [genStage, setGenStage] = useState<GenerationStage | null>(
    initialState.genStage,
  );
  const taskIdRef = useRef<string | null>(initialState.taskId);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ttsConfig = useMemo(() => {
    const provider = TTS_PROVIDERS[ttsProviderId as keyof typeof TTS_PROVIDERS];
    const local = ttsProvidersConfig[ttsProviderId];
    if (!provider || !local) return null;
    const usable = provider.requiresApiKey
      ? Boolean(local.apiKey.trim())
      : Boolean(local.apiKey.trim() || local.baseUrl.trim());
    if (!usable) return null;
    return {
      providerId: ttsProviderId as TTSProviderId,
      modelId: local.modelId,
      voice: local.voice,
      speed: local.speed,
      apiKey: local.apiKey,
      baseUrl: local.baseUrl,
    };
  }, [ttsProviderId, ttsProvidersConfig]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
  }, []);

  // A teacher navigating away mid-generation must not leave a dangling
  // client-side poll loop running against an unmounted component (the task
  // itself keeps running server-side regardless — /teach/points' 编辑 flow,
  // not this component, is how a stranded task would be noticed today).
  useEffect(() => stopPolling, [stopPolling]);

  // Lets any nested editor mutate `draft` with a plain-looking recipe
  // (`kp.explanation[i].markdown = text`) instead of hand-written spreads
  // through nested arrays/objects, while still producing a fresh, immutable
  // KnowledgePoint for React to re-render from.
  const updateDraft = useCallback((recipe: (kp: KnowledgePoint) => void) => {
    setDraft((prev) => (prev ? produce(prev, recipe) : prev));
  }, []);

  const resetToNewWorkspace = useCallback(() => {
    const next = emptyTeachWorkspaceState();
    stopPolling();
    taskIdRef.current = next.taskId;
    setPhase(next.phase);
    setTopic(next.topic);
    setModule(next.module);
    setError(next.error);
    setNote(next.note);
    setDraft(next.draft);
    setVersion(next.version);
    setGenStage(next.genStage);
    router.replace("/teach", { scroll: false });
  }, [router, stopPolling]);

  // Client-side gate before publish is even attempted — catches e.g. a field
  // emptied out mid-edit with instant feedback instead of a round trip to
  // /api/kp/publish, which re-validates the same schema server-side anyway.
  const validation = useMemo(
    () => (draft ? knowledgePointSchema.safeParse(draft) : null),
    [draft],
  );
  const taxonomyValidationError = useMemo(() => {
    return taxonomyPublishValidationMessage(draft, version);
  }, [draft, version]);

  // Polls a running generation task instead of the old single blocking
  // request — /api/kp/generate now returns a taskId immediately and the
  // pipeline runs server-side, surviving this component being unmounted (see
  // stopPolling's effect above, which only stops the CLIENT from watching).
  const pollTask = useCallback(
    (taskId: string) => {
      const tick = async () => {
        try {
          const res = await fetch(
            `/api/kp/generate?taskId=${encodeURIComponent(taskId)}`,
          );
          const data = await res.json();
          if (res.status === 404) {
            // Not transient — this taskId will never resolve (stale link,
            // or a dev-only db reset). Retrying forever would silently hang
            // the page on "生成中…" with no way out.
            setError("这个生成任务不存在，可能已经过期。请重新生成。");
            setPhase("input");
            router.replace("/teach", { scroll: false });
            return;
          }
          if (!res.ok || !data.success) {
            // Any other failure is treated as transient (e.g. a momentary
            // network blip) — keep polling rather than failing the whole
            // generation over one bad poll.
            pollTimerRef.current = setTimeout(tick, POLL_INTERVAL_MS);
            return;
          }

          if (taskIdRef.current !== taskId) return; // superseded by a newer generate/cancel

          setGenStage(data.stage);

          if (data.stale) {
            // The task is still pending/running by its own status, but
            // hasn't moved in over GENERATION_STALE_MS — most likely a
            // process restart orphaned it mid-generation. Polling forever
            // would leave the teacher staring at "生成中…" indefinitely with
            // no way out, so stop and formally close it out via the existing
            // cancel endpoint (requestCancel) rather than just walking away
            // and leaving the row stuck 'running' in the database too.
            void fetch(
              `/api/kp/generate?taskId=${encodeURIComponent(taskId)}`,
              { method: "DELETE" },
            ).catch(() => {});
            setError(
              "生成似乎已经中断（超过 10 分钟没有进展），已自动取消，可以重新生成。",
            );
            setPhase("input");
            return;
          }

          if (data.status === "succeeded") {
            setDraft(data.knowledgePoint);
            setVersion(undefined);
            if (data.idRenamed) {
              setNote(
                `「${data.baseId}」这个 id 已被占用，已自动改为「${data.knowledgePoint.id}」。`,
              );
            }
            setPhase("preview");
            return;
          }
          if (data.status === "failed") {
            setError(data.error ?? "生成失败");
            setPhase("input");
            return;
          }
          if (data.status === "cancelled") {
            setError("已取消生成");
            setPhase("input");
            return;
          }

          // pending/running: keep polling.
          pollTimerRef.current = setTimeout(tick, POLL_INTERVAL_MS);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          setPhase("input");
        }
      };
      void tick();
    },
    [router],
  );

  // Resumes watching a task that was already running before this component
  // mounted (a refresh, or opening a link shared mid-generation) — the task
  // itself never stopped, only the client-side view of it did. Runs once:
  // initialTaskId is a server-resolved prop that cannot change without a
  // full navigation, which would remount this component anyway.
  useEffect(() => {
    if (initialTaskId) pollTask(initialTaskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerate = async () => {
    setPhase("generating");
    setError(null);
    setNote(null);
    setGenStage("kp-author");
    stopPolling();
    try {
      const res = await fetch("/api/kp/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getModelRequestHeaders(),
        },
        body: JSON.stringify({ topic, module: module || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? "生成失败");
        setPhase("input");
        return;
      }
      taskIdRef.current = data.taskId;
      // Carries the task into the URL so a refresh (or a shared link) can
      // resume watching it via initialTaskId instead of losing track of it —
      // this is the actual fix for "刷新即断" (DELIVERY.md known gap 4): the
      // task keeps running server-side either way, but before this the
      // client had no way to reconnect to it.
      router.replace(buildTeachTaskUrl(data.taskId, requestId), {
        scroll: false,
      });
      pollTask(data.taskId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("input");
    }
  };

  const handleCancel = async () => {
    const taskId = taskIdRef.current;
    if (!taskId) return;
    stopPolling();
    taskIdRef.current = null;
    setPhase("input");
    setError("已取消生成");
    try {
      await fetch(`/api/kp/generate?taskId=${encodeURIComponent(taskId)}`, {
        method: "DELETE",
      });
    } catch {
      // The task keeps running server-side either way; the teacher can
      // still see the eventual result from /teach/points once it lands.
    }
  };

  const handlePublish = async () => {
    if (!draft || validation?.success === false) return;
    setPhase("publishing");
    setError(null);
    try {
      const publishPayload =
        version === undefined ? draft : { ...draft, expectedVersion: version };
      const res = await fetch("/api/kp/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          ttsConfig ? { ...publishPayload, ttsConfig } : publishPayload,
        ),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? "发布失败");
        setPhase("preview");
        return;
      }
      setVersion(data.version);
      setPhase("published");

      // Second call rather than threading requestId through /api/kp/publish:
      // publishing a knowledge point has no business knowing about the student
      // request queue. The failure mode here is benign and visible — the point
      // is published, the request sits in `generating`, and the teacher closes
      // it from the queue in one click.
      if (requestId) {
        try {
          const r = await fetch("/api/topic-requests", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: requestId,
              status: "published",
              kpId: draft.id,
            }),
          });
          if (!r.ok) throw new Error(String(r.status));
        } catch {
          setError("知识点已发布，但点播记录未更新，请到点播队列手动标记。");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("preview");
    }
  };

  if (phase === "input" || phase === "generating") {
    return (
      <>
        <SiteHeader>
          <div className="flex items-center gap-3 text-sm">
            <Link
              href="/teach/points"
              className="text-muted-foreground hover:text-foreground"
            >
              知识点
            </Link>
            <Link
              href="/teach/class"
              className="text-muted-foreground hover:text-foreground"
            >
              学情
            </Link>
            <Link
              href="/teach/roster"
              className="text-muted-foreground hover:text-foreground"
            >
              花名册
            </Link>
            {/* Counts live in the header because both features are worthless
                if the teacher never opens them — the point-request queue and
                the question stream are the two places student demand shows up. */}
            <Link
              href="/teach/requests"
              className="text-muted-foreground hover:text-foreground"
            >
              点播{pendingRequestCount > 0 && ` (${pendingRequestCount})`}
            </Link>
            <Link
              href="/teach/class/questions"
              className="text-muted-foreground hover:text-foreground"
            >
              提问{recentQuestionCount > 0 && ` (${recentQuestionCount})`}
            </Link>
            <Link
              href="/teach/sources"
              className="text-muted-foreground hover:text-foreground"
            >
              知识库
            </Link>
          </div>
        </SiteHeader>
        <div className="mx-auto grid w-full max-w-5xl gap-6 p-6 sm:p-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          <section className="flex flex-col gap-4">
            <h1 className="text-xl font-semibold">教师备课助手</h1>
            <p className="text-sm text-muted-foreground">
              输入一个知识点，AI
              生成讲解结构、示例、常见误区和编程练习草稿供你审阅。
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="topic">知识点</Label>
              <Input
                id="topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="例如：两个栈实现队列"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="module">所属模块（可选）</Label>
              <Input
                id="module"
                value={module}
                onChange={(e) => setModule(e.target.value)}
                placeholder="例如：栈与队列"
              />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            {phase === "generating" ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted-foreground">
                  {genStage ? STAGE_LABEL[genStage] : STAGE_LABEL["kp-author"]}
                  （3–5 分钟，可以先去做别的，回来刷新页面进度还在）
                </p>
                <Button variant="outline" onClick={handleCancel}>
                  取消
                </Button>
              </div>
            ) : (
              <Button onClick={handleGenerate} disabled={!topic.trim()}>
                生成讲解结构
              </Button>
            )}
          </section>
          <TeachDashboard
            pendingRequestCount={pendingRequestCount}
            recentQuestionCount={recentQuestionCount}
            recentKnowledgePoints={recentKnowledgePoints}
            recentTasks={recentTasks}
          />
        </div>
      </>
    );
  }

  if (phase === "published") {
    return (
      <>
        <SiteHeader />
        <div className="mx-auto flex max-w-md flex-col gap-4 p-10">
          <h1 className="text-xl font-semibold">已发布</h1>
          <p className="text-sm text-muted-foreground">
            &ldquo;{draft?.title}&rdquo; 已发布，学生现在可以在 /learn/
            {draft?.id} 看到它。
          </p>
          <div className="flex gap-3">
            <Link href={`/learn/${draft?.id}`}>
              <Button>查看学生页面</Button>
            </Link>
            <Button variant="outline" onClick={resetToNewWorkspace}>
              再写一个
            </Button>
          </div>
        </div>
      </>
    );
  }

  // preview / publishing — draft should be set at this point (set right
  // before this phase is entered); bail defensively rather than crash if not.
  if (!draft) return null;

  return (
    <TeachPreview
      draft={draft}
      onDraftChange={updateDraft}
      error={error}
      note={note}
      isReedit={version !== undefined}
      validationError={
        validation?.success === false
          ? (validation.error.issues[0]?.message ?? "内容有误，无法发布")
          : taxonomyValidationError
      }
      onRegenerate={() => setPhase("input")}
      onPublish={handlePublish}
      publishing={phase === "publishing"}
      taxonomyCatalog={taxonomyCatalog}
    />
  );
}

function TeachDashboard({
  pendingRequestCount,
  recentQuestionCount,
  recentKnowledgePoints,
  recentTasks,
}: {
  pendingRequestCount: number;
  recentQuestionCount: number;
  recentKnowledgePoints: RecentKnowledgePoint[];
  recentTasks: RecentTask[];
}) {
  return (
    <aside className="flex flex-col gap-4">
      <section className="grid gap-3 sm:grid-cols-2">
        <DashboardLink
          href="/teach/requests"
          label="待处理点播"
          value={pendingRequestCount}
        />
        <DashboardLink
          href="/teach/class/questions"
          label="近 7 天学生提问"
          value={recentQuestionCount}
        />
      </section>

      <section className="rounded-lg border p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">最近内容</h2>
          <Link
            href="/teach/points"
            className="text-xs text-primary hover:underline"
          >
            查看全部
          </Link>
        </div>
        <div className="mt-3 flex flex-col gap-2">
          {recentKnowledgePoints.map((kp) => (
            <Link
              key={kp.id}
              href={`/teach?editId=${encodeURIComponent(kp.id)}`}
              className="rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted/40"
            >
              <span className="block truncate font-medium">{kp.title}</span>
              <span className="text-xs text-muted-foreground">
                {kp.status === "published"
                  ? "已发布"
                  : kp.status === "draft"
                    ? "草稿"
                    : "已归档"}{" "}
                · {fmtTime(kp.updatedAt)}
              </span>
            </Link>
          ))}
          {recentKnowledgePoints.length === 0 && (
            <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
              暂无知识点内容
            </p>
          )}
        </div>
      </section>

      {recentTasks.length > 0 && (
        <section className="rounded-lg border p-4">
          <h2 className="text-sm font-semibold">最近生成任务</h2>
          <div className="mt-3 flex flex-col gap-2">
            {recentTasks.map((task) => (
              <Link
                key={task.id}
                href={`/teach?taskId=${encodeURIComponent(task.id)}`}
                className="rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted/40"
              >
                <span className="block truncate font-medium">{task.topic}</span>
                <span className="text-xs text-muted-foreground">
                  {taskStatusLabel(task.status)} · {STAGE_LABEL[task.stage]} ·{" "}
                  {fmtTime(task.updatedAt)}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </aside>
  );
}

function DashboardLink({
  href,
  label,
  value,
}: {
  href: string;
  label: string;
  value: number;
}) {
  return (
    <Link
      href={href}
      className="rounded-lg border p-4 transition-colors hover:bg-muted/40"
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    </Link>
  );
}

function taskStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "等待中";
    case "running":
      return "生成中";
    case "succeeded":
      return "已完成";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
    default:
      return status;
  }
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", {
    dateStyle: "short",
    timeStyle: "short",
  });
}
