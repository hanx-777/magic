"use client";

import { useState } from "react";
import { ChevronDown, FileImage, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { QuestionRow } from "@/lib/explain/analytics";

export function QuestionStream({
  hot,
  questions,
  perStudent,
  total,
  studioErrors,
  difficultKps,
}: {
  hot: Array<{ topic: string; count: number }>;
  questions: QuestionRow[];
  perStudent: Array<{
    studentNo: string;
    displayName: string;
    asked: number;
    revealed: number;
  }>;
  total: number;
  studioErrors: Array<{ errorType: string; count: number }>;
  difficultKps: Array<{
    kpId: string;
    sessionCount: number;
    studentCount: number;
  }>;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [byStudent, setByStudent] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const toggle = (id: string) => setOpenId((prev) => (prev === id ? null : id));

  // A hot topic is a phrase the model wrote, so it's better normalized than
  // what a student would type — turning it straight into a point request is
  // the cheapest path from "the class is confused about X" to "X is taught".
  const requestTopic = async (topic: string) => {
    setMessage(null);
    try {
      const res = await fetch("/api/topic-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic }),
      });
      const data = await res.json();
      setMessage(
        !res.ok || !data.success
          ? (data.error ?? "创建点播失败")
          : `已把「${topic}」放进点播队列`,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  if (total === 0) {
    return (
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        还没有学生提问。学生可从侧边栏的习题讲解，或知识点编程练习末尾进入。
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {studioErrors.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">常见代码错误</h2>
          <div className="flex flex-wrap gap-1.5">
            {studioErrors.map((item) => (
              <span key={item.errorType} className="border px-2.5 py-1 text-xs">
                {item.errorType} · {item.count}
              </span>
            ))}
          </div>
        </section>
      )}
      {difficultKps.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">高频困难知识点</h2>
          <div className="flex flex-wrap gap-1.5">
            {difficultKps.map((item) => (
              <span key={item.kpId} className="border px-2.5 py-1 text-xs">
                {item.kpId} · {item.sessionCount} 次 · {item.studentCount} 人
              </span>
            ))}
          </div>
        </section>
      )}
      {hot.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">班级困惑热词</h2>
          <p className="text-xs text-muted-foreground">
            点一下可以直接把这个话题放进点播队列。
          </p>
          <div className="flex flex-wrap gap-1.5">
            {hot.map((h) => (
              <button
                key={h.topic}
                type="button"
                onClick={() => requestTopic(h.topic)}
                className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs transition-colors hover:bg-primary/15 hover:text-primary"
                title="加入点播队列"
              >
                {h.topic}
                <span className="tabular-nums text-muted-foreground">
                  {h.count}
                </span>
                <Plus className="h-3 w-3" />
              </button>
            ))}
          </div>
          {message && (
            <p className="text-xs text-muted-foreground">{message}</p>
          )}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">
            {byStudent ? "按人看" : "提问流"}
          </h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setByStudent((v) => !v)}
          >
            {byStudent ? "看提问流" : "按人看"}
          </Button>
        </div>

        {byStudent ? (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[28rem] text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">学号</th>
                  <th className="px-4 py-2.5 font-medium">姓名</th>
                  <th className="px-4 py-2.5 font-medium">提问</th>
                  <th className="px-4 py-2.5 font-medium">看了完整解答</th>
                </tr>
              </thead>
              <tbody>
                {perStudent.map((s) => (
                  <tr key={s.studentNo} className="border-t">
                    <td className="px-4 py-2 font-mono text-xs">
                      {s.studentNo}
                    </td>
                    <td className="px-4 py-2">{s.displayName}</td>
                    <td className="px-4 py-2 tabular-nums">{s.asked}</td>
                    <td
                      className={cn(
                        "px-4 py-2 tabular-nums",
                        s.asked > 0 &&
                          s.revealed === s.asked &&
                          "font-medium text-amber-700 dark:text-amber-400",
                      )}
                    >
                      {s.revealed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {questions.map((q) => (
              <div key={q.id} className="rounded-lg border">
                <button
                  type="button"
                  onClick={() => toggle(q.id)}
                  className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/40 sm:gap-3"
                >
                  <span className="font-mono text-xs text-muted-foreground">
                    {q.studentNo}
                  </span>
                  <span className="shrink-0">{q.displayName}</span>
                  <span className="order-last min-w-0 basis-full truncate text-muted-foreground sm:order-none sm:flex-1 sm:basis-auto">
                    {q.question}
                  </span>
                  {q.offTopic && <Badge variant="secondary">疑似跑题</Badge>}
                  {q.status === "failed" && (
                    <Badge variant="secondary">未答成</Badge>
                  )}
                  {q.revealed && (
                    <Badge className="bg-amber-500/20 text-amber-900 dark:text-amber-200">
                      看了解答
                    </Badge>
                  )}
                  {q.localPassed && (
                    <Badge className="bg-emerald-600/15 text-emerald-700 dark:text-emerald-300">
                      本地通过
                    </Badge>
                  )}
                  {q.mode === "studio" && q.studioStatus === "analyzing" && (
                    <Badge variant="secondary">分析中</Badge>
                  )}
                  {q.mode === "studio" && q.completionStatus === "completed" && (
                    <Badge variant="secondary">流程完成</Badge>
                  )}
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {new Date(q.createdAt).toLocaleString("zh-CN", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 shrink-0 transition-transform",
                      openId === q.id && "rotate-180",
                    )}
                  />
                </button>
                {openId === q.id && (
                  <div className="flex flex-col gap-4 border-t bg-muted/30 p-4">
                    <section>
                      <p className="text-xs font-medium text-muted-foreground">
                        学生原题
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm">
                        {q.question}
                      </p>
                      {q.attachmentId && (
                        <a
                          href={`/api/learn/ask/upload?id=${encodeURIComponent(q.attachmentId)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                        >
                          <FileImage className="h-3.5 w-3.5" />
                          查看题目截图
                        </a>
                      )}
                    </section>
                    {q.mode === "studio" && (
                      <section className="grid gap-3 sm:grid-cols-3">
                        <DetailStat
                          label="流程状态"
                          value={studioStatusLabel(q.completionStatus)}
                        />
                        <DetailStat
                          label="最高提示层数"
                          value={q.highestHintLevel > 0 ? `${q.highestHintLevel} 层` : "未使用"}
                        />
                        <DetailStat
                          label="完整解答"
                          value={q.revealed ? "已查看" : "未查看"}
                        />
                      </section>
                    )}
                    {Object.keys(q.checkpointAnswers).length > 0 && (
                      <section>
                        <p className="text-xs font-medium text-muted-foreground">
                          检查点回答
                        </p>
                        <div className="mt-2 grid gap-2">
                          {Object.entries(q.checkpointAnswers).map(
                            ([stepId, answer]) => (
                              <div key={stepId} className="rounded-md border bg-background p-3">
                                <p className="text-xs font-medium text-muted-foreground">
                                  {stepId}
                                </p>
                                <p className="mt-1 whitespace-pre-wrap text-sm">
                                  {answer}
                                </p>
                              </div>
                            ),
                          )}
                        </div>
                      </section>
                    )}
                    {q.myAttempt && (
                      <section>
                        <p className="text-xs font-medium text-muted-foreground">
                          已有思路
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-sm">
                          {q.myAttempt}
                        </p>
                      </section>
                    )}
                    {q.initialCode && (
                      <section>
                        <p className="text-xs font-medium text-muted-foreground">
                          最后保存的代码
                        </p>
                        <pre className="mt-1 max-h-64 overflow-auto bg-neutral-950 p-3 text-xs text-neutral-100">
                          {q.initialCode}
                        </pre>
                      </section>
                    )}
                    {(q.latestRun || q.finalAnswer) && (
                      <section>
                        <p className="text-xs font-medium text-muted-foreground">
                          最终结果
                        </p>
                        {q.latestRun && (
                          <p className="mt-1 text-sm">
                            运行结果：{q.latestRun.verdict ?? "未知"}
                            {typeof q.latestRun.passedCases === "number" &&
                            typeof q.latestRun.totalCases === "number"
                              ? ` · ${q.latestRun.passedCases}/${q.latestRun.totalCases} 个测试通过`
                              : ""}
                            {q.latestRun.errorType
                              ? ` · ${q.latestRun.errorType}`
                              : ""}
                          </p>
                        )}
                        {q.finalAnswer && (
                          <p className="mt-1 text-sm">
                            完整解答结论：{q.finalAnswer}
                          </p>
                        )}
                      </section>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      共 {q.turnCount} 轮
                      {q.kpId ? ` · 提问时在「${q.kpId}」页` : ""}
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function DetailStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-background p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium">{value}</p>
    </div>
  );
}

function studioStatusLabel(status: string | null): string {
  switch (status) {
    case "pending":
      return "等待分析";
    case "analyzing":
      return "分析中";
    case "ready":
      return "学习中";
    case "failed":
      return "分析失败";
    case "completed":
      return "已完成";
    default:
      return "旧会话";
  }
}
