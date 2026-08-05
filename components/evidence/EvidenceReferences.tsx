import { BookOpen, Cpu } from "lucide-react";
import type { EvidenceBundle } from "@/lib/knowledge-base/types";

interface EvidenceReferencesProps {
  evidence?: EvidenceBundle | null;
}

export function EvidenceReferences({ evidence }: EvidenceReferencesProps) {
  if (!evidence) return null;

  return (
    <section className="mt-6 space-y-3">
      <div>
        <p className="text-sm font-semibold">引用与证据</p>
        {evidence.status === "insufficient" ? (
          <p className="mt-1 text-xs text-muted-foreground">
            当前知识库证据不足，以下内容仅作为模型解释，建议由教师核对。
          </p>
        ) : null}
      </div>
      {evidence.sources.map((source) => (
        <details key={source.label} className="rounded-lg border bg-card p-3">
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <BookOpen className="size-4 text-primary" />[{source.label}]{" "}
            {source.source.title}
          </summary>
          <div className="mt-3 space-y-2 text-sm text-muted-foreground">
            <p>
              {source.source.authorOrOrganization || "来源信息待补充"}
              {source.source.edition ? ` · ${source.source.edition}` : ""}
              {source.source.chapter ? ` · ${source.source.chapter}` : ""}
              {source.source.section ? ` / ${source.source.section}` : ""}
              {" · 页码 "}
              {source.source.pageStart
                ? `${source.source.pageStart}-${source.source.pageEnd ?? source.source.pageStart}`
                : "未提供"}
            </p>
            <p className="text-xs">
              关联知识点：{source.conceptIds.join("、") || "未标注"}
            </p>
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded border bg-muted/30 p-3 text-xs leading-relaxed text-foreground">
              {source.excerpt}
            </pre>
          </div>
        </details>
      ))}
      {evidence.executions.map((execution) => (
        <details
          key={execution.label}
          className="rounded-lg border bg-card p-3"
        >
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <Cpu className="size-4 text-primary" />[{execution.label}]
            本地执行证据
          </summary>
          <div className="mt-3 space-y-2 text-sm text-muted-foreground">
            <p>{execution.summary}</p>
            <p className="text-xs">
              这是浏览器本地 Pyodide
              运行结果，由客户端报告，不是教材引用，也不是正式防作弊判题。
            </p>
            <pre className="max-h-52 overflow-auto whitespace-pre-wrap rounded border bg-muted/30 p-3 text-xs leading-relaxed text-foreground">
              {JSON.stringify(execution.payload, null, 2)}
            </pre>
          </div>
        </details>
      ))}
    </section>
  );
}
