"use client";

import { useMemo, useState } from "react";
import { Archive, Check, RotateCcw, Send, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { KnowledgeConcept } from "@/lib/knowledge/types";
import type { KnowledgeChunk, SourceRecord } from "@/lib/knowledge-base/types";

interface SourceWithChunks extends SourceRecord {
  chunks: KnowledgeChunk[];
}

interface SourceManagerProps {
  concepts: KnowledgeConcept[];
  initialSources: SourceWithChunks[];
}

const STATUS_LABEL: Record<SourceRecord["reviewStatus"], string> = {
  draft: "草稿",
  pending_review: "待审核",
  approved: "已审核",
  published: "已发布",
  archived: "已归档",
};

export function SourceManager({
  concepts,
  initialSources,
}: SourceManagerProps) {
  const [sources, setSources] = useState(initialSources);
  const [format, setFormat] = useState<"markdown" | "txt" | "json">("markdown");
  const [title, setTitle] = useState("");
  const [organization, setOrganization] = useState("MAGIC 教研组");
  const [chapter, setChapter] = useState("");
  const [section, setSection] = useState("");
  const [conceptIds, setConceptIds] = useState<string[]>([]);
  const [content, setContent] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedConcepts = useMemo(
    () => concepts.filter((concept) => conceptIds.includes(concept.id)),
    [conceptIds, concepts],
  );

  async function refreshFromAction(source: SourceRecord) {
    setSources((current) =>
      current.map((item) =>
        item.id === source.id ? { ...item, ...source } : item,
      ),
    );
  }

  async function importSource() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/knowledge/sources/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          content,
          conceptIds,
          metadata: {
            title,
            authorOrOrganization: organization,
            chapter,
            section,
            sourceType: "teacher_material",
            copyrightStatus: "team_owned",
          },
        }),
      });
      const data = (await res.json()) as {
        success: boolean;
        error?: string;
        source?: SourceRecord;
        chunkCount?: number;
        duplicate?: boolean;
      };
      if (!res.ok || !data.success || !data.source) {
        throw new Error(data.error ?? "导入失败");
      }
      setSources((current) =>
        data.duplicate
          ? current
          : [{ ...data.source!, chunks: [] }, ...current],
      );
      setMessage(`已导入 ${data.chunkCount ?? 0} 个片段`);
      setTitle("");
      setChapter("");
      setSection("");
      setContent("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function runAction(
    source: SourceRecord,
    action: "submit_review" | "approve" | "publish" | "archive" | "restore",
  ) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/knowledge/sources/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, expectedVersion: source.version }),
      });
      const data = (await res.json()) as {
        success: boolean;
        error?: string;
        source?: SourceRecord;
      };
      if (!res.ok || !data.success || !data.source) {
        throw new Error(data.error ?? "操作失败");
      }
      await refreshFromAction(data.source);
      setMessage("来源状态已更新");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-6">
        <header className="flex flex-col gap-2 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-primary">教师知识库</p>
            <h1 className="text-3xl font-semibold tracking-normal">
              课程来源与可追溯引用
            </h1>
          </div>
          <Button asChild variant="outline">
            <a href="/teach">返回备课</a>
          </Button>
        </header>

        <section className="grid gap-6 xl:grid-cols-[minmax(0,420px)_1fr]">
          <div className="space-y-4">
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <div className="space-y-4">
                <div>
                  <Label htmlFor="source-title">来源标题</Label>
                  <Input
                    id="source-title"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="例如：教师讲义：两个栈实现队列"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="source-org">作者或组织</Label>
                    <Input
                      id="source-org"
                      value={organization}
                      onChange={(event) => setOrganization(event.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="source-format">格式</Label>
                    <select
                      id="source-format"
                      className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                      value={format}
                      onChange={(event) =>
                        setFormat(event.target.value as typeof format)
                      }
                    >
                      <option value="markdown">Markdown</option>
                      <option value="txt">TXT</option>
                      <option value="json">结构化 JSON</option>
                    </select>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="source-chapter">章节</Label>
                    <Input
                      id="source-chapter"
                      value={chapter}
                      onChange={(event) => setChapter(event.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="source-section">小节</Label>
                    <Input
                      id="source-section"
                      value={section}
                      onChange={(event) => setSection(event.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="source-concepts">关联知识点</Label>
                  <select
                    id="source-concepts"
                    className="min-h-32 w-full rounded-md border bg-background px-3 py-2 text-sm"
                    multiple
                    value={conceptIds}
                    onChange={(event) =>
                      setConceptIds(
                        Array.from(event.target.selectedOptions).map(
                          (option) => option.value,
                        ),
                      )
                    }
                  >
                    {concepts.map((concept) => (
                      <option key={concept.id} value={concept.id}>
                        {concept.title} · {concept.id}
                      </option>
                    ))}
                  </select>
                  <p className="mt-2 text-xs text-muted-foreground">
                    已选 {selectedConcepts.length} 个，发布后可用于检索。
                  </p>
                </div>
                <div>
                  <Label htmlFor="source-content">来源正文</Label>
                  <Textarea
                    id="source-content"
                    value={content}
                    onChange={(event) => setContent(event.target.value)}
                    className="min-h-52"
                    placeholder={
                      format === "json"
                        ? '{"sections":[{"headingPath":["栈与队列"],"text":"..."}]}'
                        : "粘贴已确认版权和来源的课程片段"
                    }
                  />
                </div>
                <Button
                  type="button"
                  onClick={importSource}
                  disabled={
                    busy ||
                    !title.trim() ||
                    !content.trim() ||
                    conceptIds.length === 0
                  }
                >
                  <Upload className="mr-2 size-4" />
                  导入草稿
                </Button>
                {message ? (
                  <p className="text-sm text-muted-foreground">{message}</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {sources.length === 0 ? (
              <div className="rounded-lg border bg-card p-8 text-sm text-muted-foreground">
                还没有可管理的课程来源。导入的草稿需要审核和发布后才会进入检索。
              </div>
            ) : null}
            {sources.map((source) => (
              <article
                key={source.id}
                className="rounded-lg border bg-card p-4 shadow-sm"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold">{source.title}</h2>
                      <span className="rounded border px-2 py-0.5 text-xs text-muted-foreground">
                        {STATUS_LABEL[source.reviewStatus]}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {source.authorOrOrganization || "来源信息待补充"} ·{" "}
                      {source.chapter || "章节待补充"}
                      {source.section ? ` / ${source.section}` : ""}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      版本 {source.version} · 页码{" "}
                      {source.pageStart
                        ? `${source.pageStart}-${source.pageEnd ?? source.pageStart}`
                        : "未提供"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => runAction(source, "submit_review")}
                    >
                      <Send className="mr-2 size-4" />
                      提交审核
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => runAction(source, "approve")}
                    >
                      <Check className="mr-2 size-4" />
                      通过
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => runAction(source, "publish")}
                    >
                      发布索引
                    </Button>
                    {source.reviewStatus === "archived" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => runAction(source, "restore")}
                      >
                        <RotateCcw className="mr-2 size-4" />
                        恢复
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => runAction(source, "archive")}
                      >
                        <Archive className="mr-2 size-4" />
                        归档
                      </Button>
                    )}
                  </div>
                </div>
                {source.chunks.length > 0 ? (
                  <details className="mt-4 text-sm">
                    <summary className="cursor-pointer text-muted-foreground">
                      查看 {source.chunks.length} 个片段
                    </summary>
                    <div className="mt-3 space-y-2">
                      {source.chunks.slice(0, 5).map((chunk) => (
                        <pre
                          key={chunk.id}
                          className="max-h-40 overflow-auto whitespace-pre-wrap rounded border bg-muted/30 p-3 text-xs leading-relaxed"
                        >
                          {chunk.text}
                        </pre>
                      ))}
                    </div>
                  </details>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
