"use client";

import { ExplanationBlocks } from "./ExplanationBlocks";
import { ExplanationBlocksEditor } from "./ExplanationBlocksEditor";
import { SlideTextEditor } from "./SlideTextEditor";
import { ConceptCheckEditor } from "./ConceptCheckEditor";
import { ModuleTabs } from "./ModuleTabs";
import { DiagramView } from "./DiagramView";
import { ConceptCheck } from "./ConceptCheck";
import { ModuleSwitcher, type ModuleDef } from "./ModuleSwitcher";
import { PyodideRunner } from "@/components/code-judge/PyodideRunner";
import { ExerciseEditPanel } from "@/components/code-judge/ExerciseEditPanel";
import { AskModuleCard } from "./AskModule";
import { LecturePlayer } from "@/components/lecture/LecturePlayer";
import { useKpProgress } from "@/lib/progress/use-kp-progress";
import { reportProgress } from "@/lib/progress/client";
import type { KnowledgePoint } from "@/lib/kp/types";

export interface KnowledgePointPageProps {
  kp: KnowledgePoint;
  embedded?: boolean;
  /** Teacher authoring workspace only — lets each module surface a "编辑" tab/panel over its text content. */
  editable?: boolean;
  onDraftChange?: (recipe: (kp: KnowledgePoint) => void) => void;
  /**
   * Persist and restore the signed-in student's work. Only the real student
   * route passes this; the teacher preview leaves it off so a teacher trying
   * out their own draft never writes rows into the class's records.
   */
  trackProgress?: boolean;
}

export function knowledgePointModuleLabels(kp: KnowledgePoint): string[] {
  return [
    ...(kp.visual ? ["流程拆解"] : []),
    "讲解",
    ...(kp.conceptCheck.length > 0 ? ["概念检查"] : []),
    "编程练习",
  ];
}

export function askHrefForKnowledgePoint(kpId: string): string {
  return `/learn/ask?kpId=${encodeURIComponent(kpId)}`;
}

/**
 * Full-screen learning modules — an optional execution flow, 讲解 (lecture),
 * 概念检查 (concept check), and 编程练习 (coding exercise) — switched via
 * ModuleSwitcher's prev/next/expand-to-jump controls instead of one
 * continuously-scrolling page.
 *
 * `editable`/`onDraftChange` are additive and optional — the real student
 * route (/learn/[kpId]) never passes them, so its rendering is byte-for-byte
 * unchanged. Only app/teach's TeachPreview passes them.
 */
export function KnowledgePointPage({
  kp,
  embedded = false,
  editable = false,
  onDraftChange,
  trackProgress = false,
}: KnowledgePointPageProps) {
  const canEdit = editable && !!onDraftChange;
  const {
    initialAnswers,
    initialCode,
    initialInsight,
    loaded,
    lectureSessionId,
  } = useKpProgress(kp.id, trackProgress);

  function renderLectureContent(isActive: boolean) {
    return kp.studentLecture.scenes.length > 0 ? (
      <LecturePlayer
        scenes={kp.studentLecture.scenes}
        active={isActive}
        onCompleted={
          trackProgress
            ? () =>
                void reportProgress({
                  kind: "lecture",
                  kpId: kp.id,
                  sessionId: lectureSessionId,
                  completed: true,
                })
            : undefined
        }
      />
    ) : (
      <ExplanationBlocks blocks={kp.explanation} />
    );
  }

  const flowModule: ModuleDef | null = kp.visual
    ? {
        id: "flow",
        label: "流程拆解",
        content: () => (
          <div
            className="h-full min-w-0 overflow-y-auto overflow-x-hidden p-6 sm:p-8"
            data-testid="kp-flow-module"
          >
            <div className="mx-auto flex min-w-0 w-full max-w-6xl flex-col gap-5">
              <div>
                <p className="text-sm font-medium text-primary">执行流程</p>
                <h1 className="mt-1 text-xl font-semibold tracking-normal sm:text-2xl">
                  执行流程拆解
                </h1>
              </div>
              <DiagramView config={kp.visual!} />
            </div>
          </div>
        ),
      }
    : null;

  const modules: ModuleDef[] = [
    ...(flowModule ? [flowModule] : []),
    {
      id: "lecture",
      label: "讲解",
      content: (isActive) =>
        canEdit ? (
          <div className="h-full w-full overflow-hidden p-6 sm:p-8">
            <ModuleTabs
              fill
              preview={
                <div className="mx-auto flex h-full min-w-0 w-full max-w-5xl flex-col gap-6">
                  {renderLectureContent(isActive)}
                </div>
              }
              editor={
                <div className="mx-auto w-full max-w-3xl">
                  {kp.studentLecture.scenes.length > 0 ? (
                    // A non-empty deck always wins over `explanation` for
                    // students (see renderLectureContent above) — editing
                    // `explanation` here would silently do nothing, so the
                    // two editors are mutually exclusive on the same
                    // condition the render path already uses.
                    <SlideTextEditor
                      scenes={kp.studentLecture.scenes}
                      onChange={(next) =>
                        onDraftChange!(
                          (draft) => void (draft.studentLecture.scenes = next),
                        )
                      }
                    />
                  ) : (
                    <ExplanationBlocksEditor
                      blocks={kp.explanation}
                      onChange={(next) =>
                        onDraftChange!(
                          (draft) => void (draft.explanation = next),
                        )
                      }
                    />
                  )}
                </div>
              }
            />
          </div>
        ) : (
          <div className="mx-auto flex h-full min-w-0 w-full max-w-5xl flex-col gap-6 overflow-y-auto overflow-x-hidden p-6 sm:p-8">
            {renderLectureContent(isActive)}
          </div>
        ),
    },
    ...(kp.conceptCheck.length > 0
      ? [
          {
            id: "concept-check",
            label: "概念检查",
            content: () =>
              canEdit ? (
                <div className="h-full w-full overflow-hidden p-6 sm:p-8">
                  <ModuleTabs
                    fill
                    preview={
                      <div className="mx-auto flex h-full min-w-0 w-full max-w-2xl flex-col gap-3">
                        <ConceptCheck questions={kp.conceptCheck} />
                      </div>
                    }
                    editor={
                      <div className="mx-auto w-full max-w-2xl">
                        <ConceptCheckEditor
                          questions={kp.conceptCheck}
                          onChange={(next) =>
                            onDraftChange!(
                              (draft) => void (draft.conceptCheck = next),
                            )
                          }
                        />
                      </div>
                    }
                  />
                </div>
              ) : (
                <div className="mx-auto flex h-full min-w-0 w-full max-w-2xl flex-col gap-3 overflow-y-auto overflow-x-hidden p-6 sm:p-8">
                  {/* Held back until the restore fetch resolves: ConceptCheck
                      seeds its answers from props on first render only, so
                      mounting early would strand a student on a blank form
                      with their saved answers unreachable. */}
                  {loaded && (
                    <ConceptCheck
                      questions={kp.conceptCheck}
                      initialAnswers={initialAnswers ?? undefined}
                      onSubmitted={
                        trackProgress
                          ? (answers) =>
                              void reportProgress({
                                kind: "concept",
                                kpId: kp.id,
                                answers,
                              })
                          : undefined
                      }
                    />
                  )}
                </div>
              ),
          } satisfies ModuleDef,
        ]
      : []),
    {
      id: "exercise",
      label: "编程练习",
      content: () => (
        <div className="mx-auto flex h-full min-w-0 w-full max-w-4xl flex-col gap-4 overflow-y-auto overflow-x-hidden p-6 sm:p-8">
          {canEdit && (
            <ExerciseEditPanel
              exercise={kp.exercise}
              onChange={(next) =>
                onDraftChange!((draft) => void (draft.exercise = next))
              }
            />
          )}
          {loaded && (
            <PyodideRunner
              exercise={kp.exercise}
              initialCode={initialCode ?? undefined}
              initialInsight={initialInsight}
              onResult={
                trackProgress
                  ? (report, submittedCode, context) =>
                      reportProgress({
                        kind: "code",
                        kpId: kp.id,
                        code: submittedCode,
                        verdict: report.verdict,
                        passedCases: report.cases.filter(
                          (c) => c.verdict === "AC",
                        ).length,
                        totalCases: report.cases.length,
                        totalMs: report.totalMs,
                        hintLevel: context.hintLevel,
                        report,
                      })
                  : undefined
              }
              onHintViewed={
                trackProgress
                  ? (level) =>
                      void reportProgress({
                        kind: "hint",
                        kpId: kp.id,
                        level,
                        sourceId: lectureSessionId,
                      })
                  : undefined
              }
            />
          )}
          {trackProgress && (
            <AskModuleCard href={askHrefForKnowledgePoint(kp.id)} />
          )}
        </div>
      ),
    },
  ];

  return (
    <ModuleSwitcher
      modules={modules}
      eyebrow={embedded ? undefined : kp.module}
      title={embedded ? undefined : kp.title}
      backHref={embedded ? undefined : "/learn"}
      embedded={embedded}
    />
  );
}
