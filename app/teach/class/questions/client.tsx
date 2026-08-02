'use client';

import { useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { QuestionRow } from '@/lib/explain/analytics';

export function QuestionStream({
  hot,
  questions,
  perStudent,
  total,
}: {
  hot: Array<{ topic: string; count: number }>;
  questions: QuestionRow[];
  perStudent: Array<{ studentNo: string; displayName: string; asked: number; revealed: number }>;
  total: number;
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
      const res = await fetch('/api/topic-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
      });
      const data = await res.json();
      setMessage(
        !res.ok || !data.success
          ? (data.error ?? '创建点播失败')
          : `已把「${topic}」放进点播队列`,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  if (total === 0) {
    return (
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        还没有学生提问。学生可以在「知识点」页的「习题讲解」里贴自己的题。
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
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
                <span className="tabular-nums text-muted-foreground">{h.count}</span>
                <Plus className="h-3 w-3" />
              </button>
            ))}
          </div>
          {message && <p className="text-xs text-muted-foreground">{message}</p>}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{byStudent ? '按人看' : '提问流'}</h2>
          <Button variant="outline" size="sm" onClick={() => setByStudent((v) => !v)}>
            {byStudent ? '看提问流' : '按人看'}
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
                    <td className="px-4 py-2 font-mono text-xs">{s.studentNo}</td>
                    <td className="px-4 py-2">{s.displayName}</td>
                    <td className="px-4 py-2 tabular-nums">{s.asked}</td>
                    <td
                      className={cn(
                        'px-4 py-2 tabular-nums',
                        s.asked > 0 &&
                          s.revealed === s.asked &&
                          'font-medium text-amber-700 dark:text-amber-400',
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
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/40"
                >
                  <span className="font-mono text-xs text-muted-foreground">{q.studentNo}</span>
                  <span className="shrink-0">{q.displayName}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {q.question}
                  </span>
                  {q.offTopic && <Badge variant="secondary">疑似跑题</Badge>}
                  {q.status === 'failed' && <Badge variant="secondary">未答成</Badge>}
                  {q.revealed && (
                    <Badge className="bg-amber-500/20 text-amber-900 dark:text-amber-200">
                      看了解答
                    </Badge>
                  )}
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {new Date(q.createdAt).toLocaleString('zh-CN', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 transition-transform',
                      openId === q.id && 'rotate-180',
                    )}
                  />
                </button>
                {openId === q.id && (
                  <div className="border-t bg-muted/30 p-4">
                    <p className="whitespace-pre-wrap text-sm">{q.question}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      共 {q.turnCount} 轮
                      {q.kpId ? ` · 提问时在「${q.kpId}」页` : ''}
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
