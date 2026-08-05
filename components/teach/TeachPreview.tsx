"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { KnowledgePointPage } from "@/components/knowledge/KnowledgePointPage";
import { ModuleTabs } from "@/components/knowledge/ModuleTabs";
import { TeacherNotesEditor } from "./TeacherNotesEditor";
import { SiteBrand } from "@/components/site-brand";
import { GlobalControls } from "@/components/global-controls";
import { LecturePlayer } from "@/components/lecture/LecturePlayer";
import { cn } from "@/lib/utils";
import type { KnowledgePoint } from "@/lib/kp/types";
import type { KnowledgeConcept } from "@/lib/knowledge/types";
import { KnowledgeTaxonomyEditor } from "./KnowledgeTaxonomyEditor";

type PreviewMode = "student" | "teacher";

export interface TeachPreviewProps {
  draft: KnowledgePoint;
  onDraftChange: (recipe: (kp: KnowledgePoint) => void) => void;
  error?: string | null;
  /** Non-blocking info, e.g. the id-collision auto-rename from /api/kp/generate. */
  note?: string | null;
  /** True when publish will call updateKnowledgePoint (a re-edit), not createKnowledgePoint. */
  isReedit?: boolean;
  /** Non-null when `draft` currently fails schema validation — blocks publish. */
  validationError?: string | null;
  onRegenerate: () => void;
  onPublish: () => void;
  publishing?: boolean;
  taxonomyCatalog?: KnowledgeConcept[];
}

/**
 * The teacher-workspace preview: a "学生演示 / 教师演示" toggle over two
 * genuinely independent presentation flows — switching tabs swaps which
 * deck's LecturePlayer is mounted, not a visibility flag over one shared
 * dataset. Extracted out of app/teach/page.tsx so it can be exercised
 * against already-generated content (e.g. app/dev/teach-preview-demo)
 * without spending a fresh LLM call on every check.
 */
export function TeachPreview({
  draft,
  onDraftChange,
  error,
  note,
  isReedit = false,
  validationError,
  onRegenerate,
  onPublish,
  publishing = false,
  taxonomyCatalog = [],
}: TeachPreviewProps) {
  const [previewMode, setPreviewMode] = useState<PreviewMode>("student");

  return (
    <div className="flex h-dvh flex-col">
      <div className="flex shrink-0 flex-col gap-3 border-b bg-background/95 px-6 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <SiteBrand />
            {isReedit && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                重新编辑
              </span>
            )}
            <p className="truncate text-sm text-muted-foreground">
              {previewMode === "student"
                ? `学生演示 — 下方页面是学生打开 /learn/${draft.id} 看到的内容`
                : "教师演示 — 仅教师可见，用于备课预演，学生看不到这份内容"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {error && <span className="text-xs text-red-600">{error}</span>}
            {!error && validationError && (
              <span className="text-xs text-amber-600">{validationError}</span>
            )}
            {!error && !validationError && note && (
              <span className="text-xs text-muted-foreground">{note}</span>
            )}
            <Button variant="outline" size="sm" onClick={onRegenerate}>
              重新生成
            </Button>
            <Button
              size="sm"
              onClick={onPublish}
              disabled={publishing || !!validationError}
            >
              {publishing ? "发布中…" : isReedit ? "保存并发布" : "确认发布"}
            </Button>
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            <GlobalControls compact />
          </div>
        </div>

        {/* 学生端和教师端是两套独立的演示流程，不是同一份数据加可见性标记 —— 切换只影响预览看到的是哪一套 */}
        <div className="flex w-fit gap-1 rounded-lg bg-muted/60 p-1">
          {(
            [
              ["student", "学生演示"],
              ["teacher", "教师演示"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setPreviewMode(mode)}
              className={cn(
                "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                previewMode === mode
                  ? "bg-background shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {previewMode === "student" && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full flex-col">
            {taxonomyCatalog.length > 0 && (
              <div className="border-b bg-background px-6 py-4">
                <KnowledgeTaxonomyEditor
                  draft={draft}
                  concepts={taxonomyCatalog}
                  onDraftChange={onDraftChange}
                />
              </div>
            )}
            <div className="min-h-0 flex-1">
              <KnowledgePointPage
                kp={draft}
                embedded
                editable
                onDraftChange={onDraftChange}
              />
            </div>
          </div>
        </div>
      )}

      {previewMode === "teacher" && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-6 sm:p-10">
            <header className="flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">{draft.module}</p>
              <h1 className="text-2xl font-semibold">{draft.title}</h1>
            </header>

            {draft.teacherLecture.scenes.length > 0 ? (
              <LecturePlayer
                key={`${draft.id}-teacher`}
                scenes={draft.teacherLecture.scenes}
              />
            ) : (
              <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                这次生成没有产出教师端演示（不影响发布，学生端内容仍然完整）。
              </p>
            )}

            <div className="rounded-xl border border-dashed p-6">
              <p className="mb-3 text-xs font-semibold text-muted-foreground">
                仅教师可见，学生页面不会显示
              </p>
              <ModuleTabs
                preview={
                  <div className="flex flex-col gap-4">
                    <div>
                      <p className="text-sm font-medium">常见误区</p>
                      <ul className="mt-1 flex flex-col gap-2 text-sm">
                        {draft.teacherNotes.misconceptions.map((m, i) => (
                          <li key={i} className="rounded-lg bg-muted/40 p-2.5">
                            <p className="font-medium">{m.statement}</p>
                            <p className="text-muted-foreground">
                              为什么错：{m.whyWrong}
                            </p>
                            <p className="text-muted-foreground">
                              如何纠正：{m.correction}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-sm font-medium">教学建议</p>
                      <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
                        {draft.teacherNotes.suggestions.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                }
                editor={
                  <TeacherNotesEditor
                    notes={draft.teacherNotes}
                    onChange={(next) =>
                      onDraftChange((kp) => void (kp.teacherNotes = next))
                    }
                  />
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
