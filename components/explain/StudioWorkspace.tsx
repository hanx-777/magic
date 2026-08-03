"use client";

import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { Streamdown } from "streamdown";
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronRight,
  Circle,
  Code2,
  Lightbulb,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { AlgorithmTraceView } from "./AlgorithmTraceView";
import { CodeTraceRunner } from "./CodeTraceRunner";
import { PyodideRunner } from "@/components/code-judge/PyodideRunner";
import type { JudgeReport } from "@/lib/code-judge/runner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { getModelRequestHeaders } from "@/lib/client/model-headers";
import type {
  LearningEventType,
  PublicStudioStep,
} from "@/lib/explain/studio-schema";
import type {
  LearningEvent,
  PublicStudioSession,
} from "@/lib/explain/studio-store";
import type { ExplainTurn } from "@/lib/explain/store";
import {
  completedStudioStepIds,
  restoredStudioStepId,
} from "@/lib/explain/workspace-state";

interface StudioResponse {
  success: boolean;
  request: PublicStudioSession;
  events: LearningEvent[];
  turns: ExplainTurn[];
  error?: string;
  currentWorkspaceRevision?: number;
  workspaceRevision?: number;
}

interface ProgressSnapshot {
  activeStepId: string | null;
  code: string;
  answers: Record<string, string>;
  latestRun: JudgeReport | null;
}

interface ProgressConflict {
  currentWorkspaceRevision: number;
  localSnapshot: ProgressSnapshot;
}

interface SolutionPayload {
  solution?: string;
  answer?: string;
  commonMistakes?: string[];
}

export const SOLUTION_VIEW_ID = "__studio_solution__";

export type StudioWorkspaceNavigationItem =
  | { kind: "step"; step: PublicStudioStep; index: number }
  | { kind: "solution"; id: typeof SOLUTION_VIEW_ID; label: "完整解答" };

export function studioWorkspaceNavigationItems(
  steps: PublicStudioStep[],
  hasSolution: boolean,
): StudioWorkspaceNavigationItem[] {
  const items: StudioWorkspaceNavigationItem[] = steps.map((step, index) => ({
    kind: "step",
    step,
    index,
  }));
  if (hasSolution)
    items.push({ kind: "solution", id: SOLUTION_VIEW_ID, label: "完整解答" });
  return items;
}

export function restoredStudioWorkspaceViewId(
  steps: PublicStudioStep[],
  restoredActiveStepId: string | null | undefined,
  hasSolution: boolean,
  fallbackId: string | null = steps[0]?.id ?? null,
): string | null {
  if (restoredActiveStepId === SOLUTION_VIEW_ID) {
    return hasSolution ? SOLUTION_VIEW_ID : fallbackId;
  }
  if (
    restoredActiveStepId &&
    steps.some((step) => step.id === restoredActiveStepId)
  ) {
    return restoredActiveStepId;
  }
  return fallbackId;
}

function solutionFromTurns(turns: ExplainTurn[]): SolutionPayload | undefined {
  const payload = [...turns].reverse().find(
    (turn) => turn.kind === "solution",
  )?.payload;
  return payload && typeof payload === "object"
    ? (payload as SolutionPayload)
    : undefined;
}

function compactJudgeReport(report: JudgeReport | null): JudgeReport | null {
  if (!report) return null;
  const shorten = (value: string | undefined, limit: number) =>
    value === undefined ? undefined : value.slice(0, limit);
  return {
    verdict: report.verdict,
    totalMs: Math.min(report.totalMs, 300000),
    cases: report.cases.slice(0, 12).map((item) => ({
      ...item,
      caseId: item.caseId.slice(0, 80),
      description: shorten(item.description, 500),
      actualOutput: shorten(item.actualOutput, 2000),
      expectedOutput: item.expectedOutput.slice(0, 2000),
      errorMessage: shorten(item.errorMessage, 2000),
      errorType: shorten(item.errorType, 120),
    })),
  };
}

export function StudioWorkspace({
  initialSession,
  initialEvents,
  initialTurns,
  solutionEnabled,
}: {
  initialSession: PublicStudioSession;
  initialEvents: LearningEvent[];
  initialTurns: ExplainTurn[];
  solutionEnabled: boolean;
}) {
  const restoredWorkspace = initialSession.workspaceState;
  const initialSolution = solutionFromTurns(initialTurns);
  const [session, setSession] = useState(initialSession);
  const [events, setEvents] = useState(initialEvents);
  const [turns, setTurns] = useState(initialTurns);
  const [workingCode, setWorkingCode] = useState(() => {
    if (restoredWorkspace) return restoredWorkspace.code;
    if (initialSession.initialCode) return initialSession.initialCode;
    const runner = initialSession.artifacts.plan?.steps.find(
      (step) => step.type === "codeRunner",
    );
    return runner?.type === "codeRunner" ? runner.starterCode : "";
  });
  const [activeStepId, setActiveStepId] = useState<string | null>(() => {
    const initialPlan = initialSession.artifacts.plan;
    if (!initialPlan) return null;
    const fallbackId = restoredStudioStepId(initialPlan.steps, initialEvents);
    return restoredStudioWorkspaceViewId(
      initialPlan.steps,
      restoredWorkspace?.activeStepId,
      !!initialSolution,
      fallbackId,
    );
  });
  const [answers, setAnswers] = useState<Record<string, string>>(
    restoredWorkspace?.answers ?? {},
  );
  const [latestReport, setLatestReport] = useState<JudgeReport | null>(
    restoredWorkspace?.latestRun ?? null,
  );
  const [revealedCalculations, setRevealedCalculations] = useState<
    Record<string, number>
  >({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progressConflict, setProgressConflict] =
    useState<ProgressConflict | null>(null);
  const [followUp, setFollowUp] = useState("");
  const followUpClientId = useRef(crypto.randomUUID());
  const workspaceRevision = useRef(initialSession.workspaceRevision);
  const progressSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const solutionHeadingRef = useRef<HTMLHeadingElement>(null);
  const [supplement, setSupplement] = useState("");

  const plan = session.artifacts.plan ?? null;
  const completedStepIds = useMemo(
    () => completedStudioStepIds(events),
    [events],
  );
  const attempted = events.some(
    (event) =>
      event.type === "checkpoint_completed" || event.type === "code_run",
  );
  const highestHint = events.reduce((highest, event) => {
    if (event.type !== "hint_revealed") return highest;
    const level = (event.payload as { level?: unknown } | null)?.level;
    return typeof level === "number" ? Math.max(highest, level) : highest;
  }, 0);
  const solution = solutionFromTurns(turns);
  const navigationItems = useMemo(
    () => studioWorkspaceNavigationItems(plan?.steps ?? [], !!solution),
    [plan?.steps, solution],
  );
  const canShowSolutionView = activeStepId === SOLUTION_VIEW_ID && !!solution;
  const activeStep = canShowSolutionView
    ? null
    : (plan?.steps.find((step) => step.id === activeStepId) ??
      plan?.steps[0] ??
      null);

  const refresh = useCallback(async () => {
    const response = await fetch(
      `/api/learn/ask?askId=${encodeURIComponent(session.id)}`,
    );
    const data = (await response.json()) as StudioResponse;
    if (!response.ok || !data.success)
      throw new Error(data.error ?? "恢复学习会话失败");
    workspaceRevision.current = data.request.workspaceRevision;
    setSession(data.request);
    setEvents(data.events ?? []);
    setTurns(data.turns ?? []);
  }, [session.id]);

  const applyWorkspaceState = useCallback(
    (
      nextSession: PublicStudioSession,
      nextTurns: ExplainTurn[] = turns,
      nextEvents: LearningEvent[] = events,
    ) => {
      const workspace = nextSession.workspaceState;
      if (!workspace) return;
      const nextPlan = nextSession.artifacts.plan;
      setWorkingCode(workspace.code);
      setAnswers(workspace.answers);
      setLatestReport(workspace.latestRun);
      setActiveStepId(
        nextPlan
          ? restoredStudioWorkspaceViewId(
              nextPlan.steps,
              workspace.activeStepId,
              !!solutionFromTurns(nextTurns),
              restoredStudioStepId(nextPlan.steps, nextEvents),
            )
          : workspace.activeStepId,
      );
    },
    [events, turns],
  );

  useEffect(() => {
    if (
      session.studioStatus !== "pending" &&
      session.studioStatus !== "analyzing"
    )
      return;
    const timer = window.setInterval(
      () => void refresh().catch((e) => setError(String(e))),
      1500,
    );
    return () => window.clearInterval(timer);
  }, [refresh, session.studioStatus]);

  useEffect(() => {
    if (!plan) return;
    if (!activeStepId) {
      setActiveStepId(restoredStudioStepId(plan.steps, events));
      return;
    }
    if (activeStepId === SOLUTION_VIEW_ID && !solution) {
      setActiveStepId(restoredStudioStepId(plan.steps, events));
    }
  }, [activeStepId, events, plan, solution]);

  useEffect(() => {
    if (canShowSolutionView) solutionHeadingRef.current?.focus();
  }, [canShowSolutionView]);

  useEffect(() => {
    if (
      !plan ||
      (session.studioStatus !== "ready" &&
        session.studioStatus !== "completed") ||
      progressConflict
    )
      return;
    const snapshot: ProgressSnapshot = {
      activeStepId,
      code: workingCode,
      answers,
      latestRun: compactJudgeReport(latestReport),
    };
    const timer = window.setTimeout(() => {
      progressSaveQueue.current = progressSaveQueue.current
        .catch(() => undefined)
        .then(async () => {
          const response = await fetch("/api/learn/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            keepalive: true,
            body: JSON.stringify({
              action: "progress",
              askId: session.id,
              workspaceState: snapshot,
              analysisGeneration: session.analysisGeneration,
              workspaceRevision: workspaceRevision.current,
            }),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) {
            if (
              response.status === 409 &&
              typeof data.currentWorkspaceRevision === "number"
            ) {
              workspaceRevision.current = data.currentWorkspaceRevision;
              setProgressConflict({
                currentWorkspaceRevision: data.currentWorkspaceRevision,
                localSnapshot: snapshot,
              });
              return;
            }
            throw new Error(data.error ?? "学习进度保存失败");
          }
          if (typeof data.workspaceRevision === "number") {
            workspaceRevision.current = data.workspaceRevision;
          }
        })
        .catch((cause) => {
          setError(cause instanceof Error ? cause.message : String(cause));
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    activeStepId,
    answers,
    latestReport,
    plan,
    progressConflict,
    session.analysisGeneration,
    session.id,
    session.studioStatus,
    workingCode,
  ]);

  const recordEvent = useCallback(
    async (type: LearningEventType, payload: Record<string, unknown>) => {
      const response = await fetch(
        `/api/learn/ask/${encodeURIComponent(session.id)}/events`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type,
            payload,
            clientId: crypto.randomUUID(),
          }),
        },
      );
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "学习记录保存失败");
      setEvents((current) =>
        current.some((event) => event.id === data.event.id)
          ? current
          : [...current, data.event],
      );
      return data.event as LearningEvent;
    },
    [session.id],
  );

  const loadCloudProgress = async () => {
    setBusy("progress-conflict");
    setError(null);
    try {
      const response = await fetch(
        `/api/learn/ask?askId=${encodeURIComponent(session.id)}`,
      );
      const data = (await response.json()) as StudioResponse;
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "载入云端进度失败");
      workspaceRevision.current = data.request.workspaceRevision;
      setSession(data.request);
      setEvents(data.events ?? []);
      setTurns(data.turns ?? []);
      applyWorkspaceState(data.request, data.turns ?? [], data.events ?? []);
      setProgressConflict(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const keepLocalProgress = async () => {
    if (!progressConflict) return;
    setBusy("progress-conflict");
    setError(null);
    try {
      const response = await fetch("/api/learn/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "progress",
          askId: session.id,
          workspaceState: progressConflict.localSnapshot,
          analysisGeneration: session.analysisGeneration,
          workspaceRevision: progressConflict.currentWorkspaceRevision,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as StudioResponse;
      if (!response.ok) {
        if (
          response.status === 409 &&
          typeof data.currentWorkspaceRevision === "number"
        ) {
          workspaceRevision.current = data.currentWorkspaceRevision;
          setProgressConflict((current) =>
            current
              ? {
                  ...current,
                  currentWorkspaceRevision: data.currentWorkspaceRevision!,
                }
              : current,
          );
          throw new Error(data.error ?? "云端进度又有更新，请选择处理方式");
        }
        throw new Error(data.error ?? "保留本页进度失败");
      }
      if (typeof data.workspaceRevision === "number") {
        workspaceRevision.current = data.workspaceRevision;
      }
      setProgressConflict(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const completeStep = async (
    stepId: string,
    payload: Record<string, unknown> = {},
  ) => {
    setBusy(stepId);
    setError(null);
    try {
      const step = plan?.steps.find((item) => item.id === stepId);
      await recordEvent("checkpoint_completed", {
        stepId,
        ...payload,
      });
      if (step?.type === "review") await refresh();
      goNext(stepId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const goNext = (stepId: string) => {
    if (!plan) return;
    const index = plan.steps.findIndex((step) => step.id === stepId);
    if (index >= 0 && plan.steps[index + 1])
      setActiveStepId(plan.steps[index + 1].id);
  };

  const revealHint = async () => {
    if (!plan || highestHint >= plan.hintCount) return;
    setBusy("hint");
    try {
      const response = await fetch(
        `/api/learn/ask/${encodeURIComponent(session.id)}/hints`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientId: crypto.randomUUID() }),
        },
      );
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "提示解锁失败");
      setEvents((current) =>
        current.some((event) => event.id === data.event.id)
          ? current
          : [...current, data.event],
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const revealSolution = async () => {
    setBusy("solution");
    setError(null);
    try {
      const response = await fetch("/api/learn/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getModelRequestHeaders(),
        },
        body: JSON.stringify({ action: "solution", askId: session.id }),
      });
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "完整解答生成失败");
      setTurns((current) => [...current, data.turn]);
      setActiveStepId(SOLUTION_VIEW_ID);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const submitFollowUp = async () => {
    if (!followUp.trim()) return;
    setBusy("followup");
    setError(null);
    try {
      const response = await fetch("/api/learn/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getModelRequestHeaders(),
        },
        body: JSON.stringify({
          action: "followup",
          askId: session.id,
          followUp,
          clientId: followUpClientId.current,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "追问失败");
      setTurns((current) => [...current, data.turn]);
      setFollowUp("");
      followUpClientId.current = crypto.randomUUID();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const retryAnalysis = async () => {
    setBusy("retry");
    setError(null);
    try {
      const response = await fetch("/api/learn/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getModelRequestHeaders(),
        },
        body: JSON.stringify({ action: "retry", askId: session.id }),
      });
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "重试失败");
      setSession((current) => ({ ...current, studioStatus: "pending" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const submitSupplement = async () => {
    if (!supplement.trim()) return;
    setBusy("supplement");
    setError(null);
    try {
      const response = await fetch("/api/learn/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getModelRequestHeaders(),
        },
        body: JSON.stringify({
          action: "supplement",
          askId: session.id,
          supplement,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success)
        throw new Error(data.error ?? "补充信息保存失败");
      setSupplement("");
      setSession((current) => ({ ...current, studioStatus: "pending" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const analysisStale =
    (session.studioStatus === "pending" ||
      session.studioStatus === "analyzing") &&
    Date.now() - (session.analysisStartedAt ?? session.updatedAt) >
      2 * 60 * 1000;

  if (analysisStale) {
    return (
      <div className="mx-auto flex min-h-[60dvh] max-w-2xl flex-col justify-center gap-4 p-6">
        <AlertTriangle className="h-7 w-7 text-amber-600" />
        <div>
          <h1 className="font-semibold">题目分析等待时间过长</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            原题、已有思路和代码都已保存，可以重新投递分析任务。
          </p>
        </div>
        <Button
          className="self-start"
          onClick={() => void retryAnalysis()}
          disabled={busy !== null}
        >
          {busy === "retry" ? "正在重投…" : "重新分析"}
        </Button>
      </div>
    );
  }

  if (
    session.studioStatus === "pending" ||
    session.studioStatus === "analyzing"
  ) {
    return (
      <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 p-8 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
        <div>
          <h1 className="font-semibold">正在分析题目并编排学习路径</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            可以离开页面，稍后回来会继续恢复。
          </p>
        </div>
      </div>
    );
  }

  if (session.studioStatus === "failed" || !plan) {
    const intake = session.artifacts.intake as { message?: string } | undefined;
    return (
      <div className="mx-auto flex min-h-[60dvh] max-w-2xl flex-col justify-center gap-4 p-6">
        <AlertTriangle className="h-7 w-7 text-amber-600" />
        <div>
          <h1 className="font-semibold">这次题目分析没有完成</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {intake?.message ??
              "题目和已有内容已经保存，可以返回后切换模型再试。"}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => void retryAnalysis()} disabled={busy !== null}>
            {busy === "retry" ? "重试中…" : "使用当前内容重试"}
          </Button>
          <Button variant="outline" onClick={() => void refresh()}>
            <RotateCcw className="h-4 w-4" />
            刷新状态
          </Button>
        </div>
      </div>
    );
  }

  if (!activeStep && !canShowSolutionView) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        当前学习路径没有可显示的步骤。
      </div>
    );
  }

  if (plan.missingInformation.length > 0) {
    return (
      <div className="mx-auto flex min-h-[60dvh] w-full max-w-2xl flex-col justify-center gap-5 p-6">
        <div>
          <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
            需要补充题目条件
          </p>
          <h1 className="mt-1 text-lg font-semibold">
            Agent 暂时无法可靠判断题意
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            原题和已有内容已经保存。补充下面的信息后，会在当前会话中重新编排讲解。
          </p>
        </div>
        <ul className="border-y py-3 text-sm">
          {plan.missingInformation.map((item) => (
            <li key={item} className="py-1">
              · {item}
            </li>
          ))}
        </ul>
        <Textarea
          value={supplement}
          onChange={(event) => setSupplement(event.target.value)}
          maxLength={2000}
          className="min-h-32"
          placeholder="补充图表数据、输入输出、约束或题目要求"
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button
          className="self-start"
          onClick={() => void submitSupplement()}
          disabled={!supplement.trim() || busy !== null}
        >
          {busy === "supplement" ? "正在重新分析…" : "补充并重新分析"}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-3.75rem)] flex-col">
      <header className="border-b px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-semibold">{plan.title}</h1>
              <Badge variant="secondary">
                {problemKindLabel(plan.problemKind)}
              </Badge>
              {session.localPassedAt && (
                <Badge className="bg-emerald-600 text-white">本地通过</Badge>
              )}
            </div>
            <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
              {plan.normalizedQuestion}
            </p>
            {session.attachmentId && (
              <a
                href={`/api/learn/ask/upload?id=${encodeURIComponent(session.attachmentId)}`}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block text-xs text-primary hover:underline"
              >
                查看原题截图
              </a>
            )}
          </div>
          <span className="text-xs text-muted-foreground">
            {completedStepIds.size}/{plan.steps.length} 个步骤已完成
          </span>
        </div>
      </header>

      {progressConflict && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-amber-500/10 px-4 py-3 text-sm sm:px-6">
          <p className="text-amber-900 dark:text-amber-100">
            云端进度已更新，自动保存已暂停。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadCloudProgress()}
              disabled={busy !== null}
            >
              载入云端进度
            </Button>
            <Button
              size="sm"
              onClick={() => void keepLocalProgress()}
              disabled={busy !== null}
            >
              保留本页进度
            </Button>
          </div>
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b p-2 xl:hidden">
        {navigationItems.map((item) =>
          item.kind === "step" ? (
            <StepButton
              key={item.step.id}
              step={item.step}
              index={item.index}
              active={item.step.id === activeStep?.id}
              completed={completedStepIds.has(item.step.id)}
              onClick={() => setActiveStepId(item.step.id)}
              compact
            />
          ) : (
            <SolutionNavButton
              key={item.id}
              active={canShowSolutionView}
              onClick={() => setActiveStepId(SOLUTION_VIEW_ID)}
              compact
            />
          ),
        )}
      </div>

      <div className="grid min-h-0 flex-1 xl:grid-cols-[13rem_minmax(0,1fr)_17rem]">
        <nav className="hidden border-r p-3 xl:flex xl:flex-col xl:gap-1">
          {navigationItems.map((item) =>
            item.kind === "step" ? (
              <StepButton
                key={item.step.id}
                step={item.step}
                index={item.index}
                active={item.step.id === activeStep?.id}
                completed={completedStepIds.has(item.step.id)}
                onClick={() => setActiveStepId(item.step.id)}
              />
            ) : (
              <SolutionNavButton
                key={item.id}
                active={canShowSolutionView}
                onClick={() => setActiveStepId(SOLUTION_VIEW_ID)}
              />
            ),
          )}
        </nav>

        <main className="min-w-0 overflow-y-auto px-5 py-6 sm:px-8">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
            {canShowSolutionView && solution ? (
              <StudioSolutionView
                solution={solution}
                turns={turns}
                headingRef={solutionHeadingRef}
                followUp={followUp}
                onFollowUpChange={setFollowUp}
                onSubmitFollowUp={() => void submitFollowUp()}
                followUpBusy={busy === "followup"}
                busy={busy !== null}
              />
            ) : (
              activeStep && (
                <>
                  <div>
                    <p className="text-xs font-medium text-primary">
                      {stepTypeLabel(activeStep.type)}
                    </p>
                    <h2 className="mt-1 text-lg font-semibold">
                      {activeStep.title}
                    </h2>
                  </div>
                  <StepContent
                    step={activeStep}
                    planHints={plan.revealedHints}
                    initialCode={session.initialCode}
                    workingCode={workingCode}
                    onWorkingCodeChange={setWorkingCode}
                    reviewStats={{
                      hintLevel: highestHint,
                      codeRuns: events.filter(
                        (event) => event.type === "code_run",
                      ).length,
                      localPassed: !!session.localPassedAt,
                      usedHints: plan.revealedHints,
                      errorTypes: [
                        ...new Set(
                          events
                            .filter((event) => event.type === "code_run")
                            .map(
                              (event) =>
                                (
                                  event.payload as {
                                    errorType?: unknown;
                                    verdict?: unknown;
                                  } | null
                                )?.errorType ??
                                (
                                  event.payload as {
                                    verdict?: unknown;
                                  } | null
                                )?.verdict,
                            )
                            .filter(
                              (item): item is string =>
                                typeof item === "string" && item !== "AC",
                            ),
                        ),
                      ],
                      relatedKpIds: plan.relatedKpIds,
                      latestReport,
                    }}
                    answer={answers[activeStep.id] ?? ""}
                    onAnswer={(answer) =>
                      setAnswers((current) => ({
                        ...current,
                        [activeStep.id]: answer,
                      }))
                    }
                    calculationCount={revealedCalculations[activeStep.id] ?? 1}
                    onRevealCalculation={() =>
                      setRevealedCalculations((current) => ({
                        ...current,
                        [activeStep.id]: (current[activeStep.id] ?? 1) + 1,
                      }))
                    }
                    completed={completedStepIds.has(activeStep.id)}
                    busy={busy === activeStep.id}
                    onComplete={(payload) =>
                      void completeStep(activeStep.id, payload)
                    }
                    onTraceComplete={() => {
                      if (completedStepIds.has(activeStep.id)) return;
                      void recordEvent("trace_completed", {
                        stepId: activeStep.id,
                      });
                    }}
                    onCodeResult={async (report, code) => {
                      setLatestReport(report);
                      await recordEvent("code_run", {
                        stepId: activeStep.id,
                        verdict: report.verdict,
                        errorType:
                          report.cases.find((item) => item.errorType)
                            ?.errorType ?? report.verdict,
                        code,
                        passedCases: report.cases.filter(
                          (item) => item.verdict === "AC",
                        ).length,
                        totalCases: report.cases.length,
                      });
                      if (report.verdict === "AC") {
                        await refresh();
                      }
                    }}
                  />
                </>
              )
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
          </div>
        </main>

        <aside className="border-t p-4 xl:border-l xl:border-t-0">
          <div className="flex flex-col gap-5 xl:sticky xl:top-4">
            <section>
              <div className="flex items-center gap-2 text-sm font-medium">
                <Lightbulb className="h-4 w-4 text-primary" />
                分层提示
              </div>
              <div className="mt-3 flex flex-col gap-2">
                {plan.revealedHints.map((hint, index) => (
                  <p
                    key={index}
                    className="border-l-2 border-primary/40 pl-3 text-sm leading-relaxed"
                  >
                    {hint}
                  </p>
                ))}
                {highestHint < plan.hintCount && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="self-start"
                    onClick={() => void revealHint()}
                    disabled={busy !== null}
                  >
                    查看第 {highestHint + 1} 层提示
                  </Button>
                )}
              </div>
            </section>

            {solutionEnabled && (
              <section className="border-t pt-4">
                {solution ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium">完整解答</p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="self-start"
                      onClick={() => setActiveStepId(SOLUTION_VIEW_ID)}
                      disabled={canShowSolutionView || busy !== null}
                    >
                      <BookOpen className="h-4 w-4" />
                      {canShowSolutionView ? "正在查看" : "打开完整解答"}
                    </Button>
                    <span className="sr-only" aria-live="polite">
                      {canShowSolutionView ? "当前正在查看完整解答" : ""}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      解答已生成，正文和追问都在主工作区阅读。
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <p className="text-xs text-muted-foreground">
                      {attempted
                        ? "已有有效尝试，可以按需查看完整解答。"
                        : "完成一个检查点或运行一次代码后开放。"}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void revealSolution()}
                      disabled={!attempted || busy !== null}
                    >
                      {busy === "solution" ? "生成中…" : "查看完整解答"}
                    </Button>
                  </div>
                )}
              </section>
            )}

            {plan.relatedKpIds.length > 0 && (
              <section className="border-t pt-4">
                <p className="text-xs font-medium text-muted-foreground">
                  相关知识点
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {plan.relatedKpIds.map((id) => (
                    <Link
                      key={id}
                      href={`/learn/${id}`}
                      className="text-sm text-primary hover:underline"
                    >
                      {id}
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function StepButton({
  step,
  index,
  active,
  completed,
  onClick,
  compact = false,
}: {
  step: PublicStudioStep;
  index: number;
  active: boolean;
  completed: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "step" : undefined}
      className={cn(
        "flex items-center gap-2 text-left text-sm transition-colors",
        compact ? "shrink-0 border-b-2 px-3 py-2" : "w-full px-2 py-2.5",
        active
          ? compact
            ? "border-primary text-foreground"
            : "bg-muted font-medium"
          : compact
            ? "border-transparent text-muted-foreground"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      {completed ? (
        <Check className="h-4 w-4 shrink-0 text-emerald-600" />
      ) : active ? (
        <ChevronRight className="h-4 w-4 shrink-0 text-primary" />
      ) : (
        <Circle className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="truncate">
        {index + 1}. {step.title}
      </span>
    </button>
  );
}

function SolutionNavButton({
  active,
  onClick,
  compact = false,
}: {
  active: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label="完整解答"
      className={cn(
        "flex items-center gap-2 text-left text-sm transition-colors",
        compact ? "shrink-0 border-b-2 px-3 py-2" : "w-full px-2 py-2.5",
        active
          ? compact
            ? "border-primary text-foreground"
            : "bg-muted font-medium"
          : compact
            ? "border-transparent text-muted-foreground"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <BookOpen className="h-4 w-4 shrink-0 text-primary" />
      <span className="truncate">完整解答</span>
    </button>
  );
}

function StudioSolutionView({
  solution,
  turns,
  headingRef,
  followUp,
  onFollowUpChange,
  onSubmitFollowUp,
  followUpBusy,
  busy,
}: {
  solution: SolutionPayload;
  turns: ExplainTurn[];
  headingRef: RefObject<HTMLHeadingElement | null>;
  followUp: string;
  onFollowUpChange: (value: string) => void;
  onSubmitFollowUp: () => void;
  followUpBusy: boolean;
  busy: boolean;
}) {
  const followUps = turns.filter((turn) => turn.kind === "followup");

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <p className="text-xs font-medium text-primary">完整解答</p>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="mt-1 text-lg font-semibold outline-none"
        >
          完整推导与答案
        </h2>
      </div>

      {solution.solution && (
        <div className="kp-markdown min-w-0 overflow-hidden break-words [&_pre]:overflow-x-auto">
          <Streamdown>{solution.solution}</Streamdown>
        </div>
      )}

      {solution.answer && (
        <section className="border-y bg-muted/50 px-4 py-4">
          <p className="text-xs font-medium text-muted-foreground">最终答案</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-base font-semibold leading-relaxed">
            {solution.answer}
          </p>
        </section>
      )}

      {solution.commonMistakes && solution.commonMistakes.length > 0 && (
        <section className="border-t pt-4">
          <p className="text-sm font-medium">常见误区</p>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-relaxed">
            {solution.commonMistakes.map((mistake) => (
              <li key={mistake} className="break-words">
                {mistake}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="border-t pt-5">
        <p className="text-sm font-medium">继续追问</p>
        <div className="mt-3 flex flex-col gap-4">
          {followUps.map((turn) => {
            const payload = turn.payload as { solution?: string };
            return (
              <div key={turn.id} className="border-b pb-4 text-sm">
                {turn.ask && <p className="font-medium">追问：{turn.ask}</p>}
                {payload.solution && (
                  <div className="kp-markdown mt-2 min-w-0 overflow-hidden break-words [&_pre]:overflow-x-auto">
                    <Streamdown>{payload.solution}</Streamdown>
                  </div>
                )}
              </div>
            );
          })}
          <Textarea
            value={followUp}
            onChange={(event) => onFollowUpChange(event.target.value)}
            maxLength={300}
            className="min-h-24"
            placeholder="还有哪里没懂？"
          />
          <Button
            variant="outline"
            className="self-start"
            onClick={onSubmitFollowUp}
            disabled={!followUp.trim() || busy}
          >
            {followUpBusy ? "思考中…" : "继续追问"}
          </Button>
        </div>
      </section>
    </article>
  );
}

function StepContent({
  step,
  planHints,
  initialCode,
  workingCode,
  onWorkingCodeChange,
  reviewStats,
  answer,
  onAnswer,
  calculationCount,
  onRevealCalculation,
  completed,
  busy,
  onComplete,
  onTraceComplete,
  onCodeResult,
}: {
  step: PublicStudioStep;
  planHints: string[];
  initialCode: string | null;
  workingCode: string;
  onWorkingCodeChange: (code: string) => void;
  reviewStats: {
    hintLevel: number;
    codeRuns: number;
    localPassed: boolean;
    usedHints: string[];
    errorTypes: string[];
    relatedKpIds: string[];
    latestReport: JudgeReport | null;
  };
  answer: string;
  onAnswer: (answer: string) => void;
  calculationCount: number;
  onRevealCalculation: () => void;
  completed: boolean;
  busy: boolean;
  onComplete: (payload: Record<string, unknown>) => void;
  onTraceComplete: () => void;
  onCodeResult: Parameters<typeof PyodideRunner>[0]["onResult"];
}) {
  switch (step.type) {
    case "explanation":
      return (
        <div className="flex flex-col gap-5">
          <div className="kp-markdown">
            <Streamdown>{step.markdown}</Streamdown>
          </div>
          <Button
            className="self-start"
            onClick={() => onComplete({ kind: "read" })}
            disabled={busy || completed}
          >
            {completed ? "已读完" : "继续"}
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      );
    case "checkpoint":
      return (
        <div className="flex max-w-2xl flex-col gap-4">
          <p className="text-sm leading-relaxed">{step.prompt}</p>
          {step.options ? (
            <div className="grid gap-2">
              {step.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => onAnswer(option)}
                  className={cn(
                    "border px-4 py-3 text-left text-sm transition-colors",
                    answer === option
                      ? "border-primary bg-primary/5"
                      : "hover:bg-muted/50",
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          ) : (
            <Textarea
              value={answer}
              onChange={(event) => onAnswer(event.target.value)}
              className="min-h-28"
              placeholder="写下你的判断或计算过程"
            />
          )}
          <Button
            className="self-start"
            onClick={() => onComplete({ answer })}
            disabled={!answer.trim() || busy || completed}
          >
            {completed ? "已提交" : busy ? "保存中…" : "提交并继续"}
          </Button>
        </div>
      );
    case "calculation": {
      const visible = step.items.slice(0, calculationCount);
      return (
        <div className="flex max-w-2xl flex-col gap-4">
          <code className="max-w-full break-all bg-muted px-3 py-2 text-sm">
            {step.expression}
          </code>
          <div className="border-y">
            {visible.map((item, index) => (
              <div
                key={`${item.label}-${index}`}
                className="grid grid-cols-1 gap-1 border-t px-3 py-3 first:border-t-0 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3"
              >
                <span className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
                <span className="min-w-0 break-all font-mono text-sm">
                  {item.value}
                </span>
              </div>
            ))}
          </div>
          {visible.length < step.items.length ? (
            <Button
              variant="outline"
              className="self-start"
              onClick={onRevealCalculation}
            >
              显示下一步
            </Button>
          ) : (
            <Button
              className="self-start"
              onClick={() => onComplete({ kind: "calculation" })}
              disabled={completed || busy}
            >
              {completed ? "已完成" : "我理解了"}
            </Button>
          )}
        </div>
      );
    }
    case "algorithmTrace":
      return (
        <AlgorithmTraceView
          frames={step.frames}
          onCompleted={onTraceComplete}
        />
      );
    case "codeTrace":
      return (
        <CodeTraceRunner
          code={workingCode}
          onCodeChange={onWorkingCodeChange}
          testSnippet={step.sampleInput}
          focus={step.focus}
          onCompleted={onTraceComplete}
        />
      );
    case "codeRunner":
      return (
        <PyodideRunner
          exercise={{
            type: "code",
            language: "python",
            description: step.description,
            starterCode: step.starterCode,
            testCases: step.testCases,
            hints: planHints,
            solution: "",
          }}
          initialCode={initialCode || undefined}
          value={workingCode}
          onChange={onWorkingCodeChange}
          initialReport={reviewStats.latestReport}
          onResult={onCodeResult}
        />
      );
    case "review":
      return (
        <div className="flex max-w-2xl flex-col gap-4">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Code2 className="h-4 w-4 text-primary" />
            把这次方法带到下一道题
          </div>
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
            {step.prompts.map((prompt) => (
              <li key={prompt}>{prompt}</li>
            ))}
          </ul>
          <div className="grid grid-cols-3 border-y py-3 text-center">
            <div>
              <p className="text-xs text-muted-foreground">使用提示</p>
              <p className="mt-1 font-semibold tabular-nums">
                {reviewStats.hintLevel} 层
              </p>
            </div>
            <div className="border-x">
              <p className="text-xs text-muted-foreground">代码运行</p>
              <p className="mt-1 font-semibold tabular-nums">
                {reviewStats.codeRuns} 次
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">完成方式</p>
              <p className="mt-1 font-semibold">
                {reviewStats.localPassed ? "本地通过" : "学习完成"}
              </p>
            </div>
          </div>
          <div className="grid gap-4 border-b pb-4 sm:grid-cols-3">
            <section>
              <p className="text-xs font-medium text-muted-foreground">
                主要卡点
              </p>
              <p className="mt-1 text-sm">
                {reviewStats.errorTypes.length > 0
                  ? reviewStats.errorTypes.join("、")
                  : reviewStats.hintLevel > 0
                    ? `使用到第 ${reviewStats.hintLevel} 层提示`
                    : "未记录明显卡点"}
              </p>
            </section>
            <section>
              <p className="text-xs font-medium text-muted-foreground">
                使用过的提示
              </p>
              <p className="mt-1 text-sm">
                {reviewStats.usedHints.length > 0
                  ? reviewStats.usedHints.join("；")
                  : "未使用提示"}
              </p>
            </section>
            <section>
              <p className="text-xs font-medium text-muted-foreground">
                关联知识点
              </p>
              <p className="mt-1 text-sm">
                {reviewStats.relatedKpIds.length > 0
                  ? reviewStats.relatedKpIds.join("、")
                  : "暂无课程关联"}
              </p>
            </section>
          </div>
          <Button
            className="self-start"
            onClick={() => onComplete({ kind: "review" })}
            disabled={completed || busy}
          >
            {completed ? "本次学习已完成" : "完成本次学习"}
          </Button>
        </div>
      );
  }
}

function stepTypeLabel(type: PublicStudioStep["type"]): string {
  return {
    explanation: "题意拆解",
    checkpoint: "概念检查",
    calculation: "公式演算",
    algorithmTrace: "算法动画",
    codeTrace: "代码跟踪",
    codeRunner: "Python 运行",
    review: "学习回顾",
  }[type];
}

function problemKindLabel(kind: string): string {
  return (
    {
      programming: "编程题",
      algorithm: "算法题",
      calculation: "计算题",
      concept: "概念题",
      mixed: "综合题",
    }[kind] ?? kind
  );
}
