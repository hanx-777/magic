'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Lightbulb } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { TOPIC_MAX_LENGTH } from '@/lib/topics/normalize';
import type { TopicRequest } from '@/lib/topics/types';

export interface TopicRequestBoxProps {
  /** Prefill, e.g. from a topic the explanation model named. */
  initialTopic?: string;
  onSubmitted?: (request: TopicRequest) => void;
  compact?: boolean;
}

/**
 * 「我想学…」的提交框。
 *
 * The type-ahead is the part that matters: it is what actually stops a
 * near-duplicate row from being created, by showing the student the existing
 * request (or the already-published knowledge point) before they submit.
 * Normalization catches the mechanical variants; this catches the rest.
 */
export function TopicRequestBox({ initialTopic, onSubmitted, compact }: TopicRequestBoxProps) {
  const [topic, setTopic] = useState(initialTopic ?? '');
  const [note, setNote] = useState('');
  const [suggestions, setSuggestions] = useState<TopicRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = topic.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      fetch(`/api/topic-requests?suggest=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((d) => setSuggestions(d?.suggestions ?? []))
        .catch(() => setSuggestions([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [topic]);

  const submit = useCallback(
    async (value: string) => {
      setBusy(true);
      setError(null);
      setMessage(null);
      try {
        const res = await fetch('/api/topic-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: value, note: note || undefined }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setError(data.error ?? '提交失败');
          return;
        }
        if (!data.recorded) {
          setMessage('当前未启用身份，点播不会被保存。');
          return;
        }
        setMessage(`已记下，等老师处理 · 目前 ${data.request.voteCount} 人想学`);
        setTopic('');
        setNote('');
        setSuggestions([]);
        onSubmitted?.(data.request);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [note, onSubmitted],
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Input
          value={topic}
          maxLength={TOPIC_MAX_LENGTH}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="想学但还没有的知识点，例如：并查集"
          aria-label="想学的知识点"
        />
        <Button onClick={() => submit(topic)} disabled={busy || topic.trim().length < 2}>
          {busy ? '提交中…' : '我想学'}
        </Button>
      </div>

      {suggestions.length > 0 && (
        <div className="flex flex-col gap-1 rounded-lg border bg-muted/30 p-2 text-xs">
          {suggestions.map((s) =>
            s.status === 'published' && s.kpId ? (
              <div key={s.id} className="flex items-center justify-between gap-2">
                <span>班级里已经有「{s.topic}」了</span>
                <Link href={`/learn/${s.kpId}`} className="shrink-0 text-primary hover:underline">
                  去学习
                </Link>
              </div>
            ) : (
              <button
                key={s.id}
                type="button"
                onClick={() => submit(s.topic)}
                disabled={busy}
                className="flex items-center justify-between gap-2 text-left hover:text-primary"
              >
                <span>
                  已经有 {s.voteCount} 位同学想学「{s.topic}」
                </span>
                <span className="shrink-0 text-primary">我也想学</span>
              </button>
            ),
          )}
        </div>
      )}

      {!compact && (
        <Textarea
          className="min-h-16 text-sm"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="想说说自己卡在哪儿吗？（可选，老师能看到）"
        />
      )}

      {message && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lightbulb className="h-3.5 w-3.5" />
          {message}
        </p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
