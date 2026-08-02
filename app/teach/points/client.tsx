'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface PointRow {
  id: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  title: string;
  module: string;
  difficulty: number;
  updatedAt: number;
}

const STATUS_LABEL: Record<PointRow['status'], string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PointsList({ initialRecords }: { initialRecords: PointRow[] }) {
  const [records, setRecords] = useState(initialRecords);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setArchived = async (id: string, action: 'archive' | 'restore') => {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch('/api/kp/archive', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? '操作失败');
        return;
      }
      setRecords((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status: action === 'archive' ? 'archived' : 'draft' } : r)),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const live = records.filter((r) => r.status !== 'archived');
  const archived = records.filter((r) => r.status === 'archived');

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6 sm:p-10">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">知识点列表</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            草稿和已发布的知识点都在这里，点「编辑」可以重新打开已发布的内容。
          </p>
        </div>
        <Link href="/teach">
          <Button size="sm">新建知识点</Button>
        </Link>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {records.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          还没有任何知识点，去「新建知识点」生成第一个。
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {live.map((r) => (
              <Row
                key={r.id}
                r={r}
                busy={busyId === r.id}
                onArchive={() => setArchived(r.id, 'archive')}
              />
            ))}
            {live.length === 0 && (
              <p className="text-sm text-muted-foreground">没有草稿或已发布的知识点。</p>
            )}
          </div>

          {archived.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold text-muted-foreground">已归档</h2>
              {archived.map((r) => (
                <Row
                  key={r.id}
                  r={r}
                  busy={busyId === r.id}
                  onRestore={() => setArchived(r.id, 'restore')}
                />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Row({
  r,
  busy,
  onArchive,
  onRestore,
}: {
  r: PointRow;
  busy: boolean;
  onArchive?: () => void;
  onRestore?: () => void;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-xl border p-4', busy && 'opacity-60')}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{r.title}</span>
          <Badge variant="secondary">{STATUS_LABEL[r.status]}</Badge>
          <span className="text-xs text-muted-foreground">{r.module}</span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          难度 {r.difficulty}/5 · v{r.version} · {formatDate(r.updatedAt)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {r.status !== 'archived' && (
          <Link href={`/teach?editId=${encodeURIComponent(r.id)}`}>
            <Button size="sm" variant="outline" disabled={busy}>
              编辑
            </Button>
          </Link>
        )}
        {r.status === 'published' && (
          <Link href={`/learn/${r.id}`} className="text-xs text-primary hover:underline">
            学生页面
          </Link>
        )}
        {onArchive && (
          <Button size="sm" variant="ghost" onClick={onArchive} disabled={busy}>
            归档
          </Button>
        )}
        {onRestore && (
          <Button size="sm" variant="ghost" onClick={onRestore} disabled={busy}>
            恢复
          </Button>
        )}
      </div>
    </div>
  );
}
