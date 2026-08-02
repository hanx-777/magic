'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { GENERATING_STALE_MS, type TopicRequest } from '@/lib/topics/types';

const STATUS_LABEL: Record<TopicRequest['status'], string> = {
  open: '待处理',
  planned: '已认领',
  generating: '生成中',
  published: '已发布',
  declined: '已婉拒',
  merged: '已合并',
};

/**
 * 教师端点播队列。
 *
 * 排序把票数放在时间前面：这一页要回答的问题是「最多人卡在哪」，不是
 * 「谁最后提交的」。
 */
export function RequestQueue({
  initialRequests,
  publishedTitles,
}: {
  initialRequests: TopicRequest[];
  publishedTitles: Record<string, string>;
}) {
  const router = useRouter();
  const [requests, setRequests] = useState(initialRequests);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mergeFrom, setMergeFrom] = useState<string | null>(null);
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState('');

  const refresh = async () => {
    const res = await fetch('/api/topic-requests');
    const data = await res.json();
    if (data?.success) setRequests(data.requests);
  };

  const patch = async (body: Record<string, unknown>) => {
    setError(null);
    setBusyId(String(body.id));
    try {
      const res = await fetch('/api/topic-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? '操作失败');
        await refresh();
        return null;
      }
      await refresh();
      return data.request as TopicRequest;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusyId(null);
    }
  };

  // Claim the row BEFORE navigating, so two teachers can't both start a
  // 2.5-5 minute generation for the same topic.
  const generate = async (r: TopicRequest) => {
    const claimed = await patch({ id: r.id, status: 'generating' });
    if (claimed) router.push(`/teach?requestId=${encodeURIComponent(r.id)}`);
  };

  const open = requests.filter((r) => r.status === 'open' || r.status === 'planned');
  const rest = requests.filter((r) => r.status !== 'open' && r.status !== 'planned');

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6 sm:p-10">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">点播队列</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            学生想学但还没发布的知识点，按想学人数排序。
          </p>
        </div>
        <Link href="/teach">
          <Button variant="outline" size="sm">
            返回备课
          </Button>
        </Link>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {requests.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          还没有学生点播。学生可以在「知识点」页提交想学的内容。
        </p>
      ) : (
        <>
          <Section title="待处理">
            {open.map((r) => (
              <Row key={r.id} r={r} busy={busyId === r.id}>
                <Button size="sm" onClick={() => generate(r)} disabled={busyId === r.id}>
                  生成并发布
                </Button>
                {r.status === 'open' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => patch({ id: r.id, status: 'planned' })}
                    disabled={busyId === r.id}
                  >
                    先认领
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setMergeFrom(mergeFrom === r.id ? null : r.id)}
                >
                  合并
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setDeclineFor(declineFor === r.id ? null : r.id)}
                >
                  婉拒
                </Button>
                {mergeFrom === r.id && (
                  <div className="mt-2 flex w-full flex-col gap-1 rounded-lg border bg-muted/30 p-2">
                    <p className="text-xs text-muted-foreground">
                      合并到哪一条？票数会一起搬过去。
                    </p>
                    {requests
                      .filter((t) => t.id !== r.id && t.status !== 'merged')
                      .map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className="text-left text-xs hover:text-primary"
                          onClick={async () => {
                            await patch({ id: r.id, status: 'merged', mergedInto: t.id });
                            setMergeFrom(null);
                          }}
                        >
                          → {t.topic}（{t.voteCount} 人）
                        </button>
                      ))}
                  </div>
                )}
                {declineFor === r.id && (
                  <div className="mt-2 flex w-full gap-2">
                    <Input
                      value={declineNote}
                      maxLength={200}
                      onChange={(e) => setDeclineNote(e.target.value)}
                      placeholder="告诉学生为什么（会展示给他们）"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await patch({
                          id: r.id,
                          status: 'declined',
                          declineNote: declineNote || undefined,
                        });
                        setDeclineFor(null);
                        setDeclineNote('');
                      }}
                    >
                      确认
                    </Button>
                  </div>
                )}
              </Row>
            ))}
            {open.length === 0 && (
              <p className="text-sm text-muted-foreground">没有待处理的点播。</p>
            )}
          </Section>

          {rest.length > 0 && (
            <Section title="已处理">
              {rest.map((r) => (
                <Row key={r.id} r={r} busy={busyId === r.id} publishedTitles={publishedTitles}>
                  {r.status === 'generating' && isStale(r) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => patch({ id: r.id, status: 'open' })}
                    >
                      退回待办
                    </Button>
                  )}
                </Row>
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function isStale(r: TopicRequest): boolean {
  // Generation runs in the teacher's browser tab; a closed tab strands the
  // row. No background job — just make the stuck state recoverable.
  return r.status === 'generating' && Date.now() - r.updatedAt > GENERATING_STALE_MS;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

function Row({
  r,
  busy,
  children,
  publishedTitles,
}: {
  r: TopicRequest;
  busy: boolean;
  children?: React.ReactNode;
  publishedTitles?: Record<string, string>;
}) {
  return (
    <div className={cn('rounded-xl border p-4', busy && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
          <Users className="h-3 w-3" />
          {r.voteCount}
        </span>
        <span className="font-medium">{r.topic}</span>
        <Badge variant="secondary">
          {STATUS_LABEL[r.status]}
          {isStale(r) && ' · 可能已中断'}
        </Badge>
        {r.kpId && (
          <Link href={`/learn/${r.kpId}`} className="text-xs text-primary hover:underline">
            {publishedTitles?.[r.kpId] ?? r.kpId}
          </Link>
        )}
      </div>
      {r.declineNote && <p className="mt-1 text-xs text-muted-foreground">说明：{r.declineNote}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
