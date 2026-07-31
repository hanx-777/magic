'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { KnowledgePointPage } from '@/components/knowledge/KnowledgePointPage';
import type { KnowledgePoint } from '@/lib/kp/types';

type Phase = 'input' | 'generating' | 'preview' | 'publishing' | 'published';

/**
 * Teacher-side authoring workspace — a single teaching-assistant AI (no
 * multi-agent classroom roster) generates a knowledge-point draft from a
 * topic, the teacher previews exactly what the student page will render
 * (the same KnowledgePointPage component, not a re-creation of it), and
 * confirms to publish. Publishing writes the same file
 * app/learn/[kpId]/page.tsx reads — the two parts of the product are one
 * pipe, not two islands.
 */
export default function TeachPage() {
  const [phase, setPhase] = useState<Phase>('input');
  const [topic, setTopic] = useState('两个栈实现队列');
  const [module, setModule] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<KnowledgePoint | null>(null);

  const handleGenerate = async () => {
    setPhase('generating');
    setError(null);
    try {
      const res = await fetch('/api/kp/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, module: module || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? '生成失败');
        setPhase('input');
        return;
      }
      setDraft(data.knowledgePoint);
      setPhase('preview');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('input');
    }
  };

  const handlePublish = async () => {
    if (!draft) return;
    setPhase('publishing');
    setError(null);
    try {
      const res = await fetch('/api/kp/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error ?? '发布失败');
        setPhase('preview');
        return;
      }
      setPhase('published');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('preview');
    }
  };

  if (phase === 'input' || phase === 'generating') {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 p-10">
        <h1 className="text-xl font-semibold">教师备课助手</h1>
        <p className="text-sm text-muted-foreground">
          输入一个知识点，AI 生成讲解结构、示例、常见误区和编程练习草稿供你审阅。
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="topic">知识点</Label>
          <Input
            id="topic"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="例如：两个栈实现队列"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="module">所属模块（可选）</Label>
          <Input
            id="module"
            value={module}
            onChange={(e) => setModule(e.target.value)}
            placeholder="例如：栈与队列"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button onClick={handleGenerate} disabled={phase === 'generating' || !topic.trim()}>
          {phase === 'generating' ? '生成中…' : '生成讲解结构'}
        </Button>
      </div>
    );
  }

  if (phase === 'published') {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 p-10">
        <h1 className="text-xl font-semibold">已发布</h1>
        <p className="text-sm text-muted-foreground">
          &ldquo;{draft?.title}&rdquo; 已发布，学生现在可以在 /learn/{draft?.id} 看到它。
        </p>
        <div className="flex gap-3">
          <Link href={`/learn/${draft?.id}`}>
            <Button>查看学生页面</Button>
          </Link>
          <Button
            variant="outline"
            onClick={() => {
              setPhase('input');
              setDraft(null);
            }}
          >
            再写一个
          </Button>
        </div>
      </div>
    );
  }

  // preview / publishing — draft is guaranteed set at this point.
  return (
    <div className="flex flex-col gap-6 pb-16">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-background/95 px-6 py-3 backdrop-blur">
        <p className="text-sm text-muted-foreground">预览 — 学生打开 /learn/{draft?.id} 会看到这个页面</p>
        <div className="flex items-center gap-2">
          {error && <span className="text-xs text-red-600">{error}</span>}
          <Button variant="outline" size="sm" onClick={() => setPhase('input')}>
            重新生成
          </Button>
          <Button size="sm" onClick={handlePublish} disabled={phase === 'publishing'}>
            {phase === 'publishing' ? '发布中…' : '确认发布'}
          </Button>
        </div>
      </div>

      {draft && <KnowledgePointPage kp={draft} />}

      {draft && (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 rounded-xl border border-dashed p-6">
          <p className="text-xs font-semibold text-muted-foreground">
            以下内容仅教师可见，学生页面不会显示
          </p>
          <div>
            <p className="text-sm font-medium">常见误区</p>
            <ul className="mt-1 flex flex-col gap-2 text-sm">
              {draft.teacherNotes.misconceptions.map((m, i) => (
                <li key={i} className="rounded-lg bg-muted/40 p-2.5">
                  <p className="font-medium">{m.statement}</p>
                  <p className="text-muted-foreground">为什么错：{m.whyWrong}</p>
                  <p className="text-muted-foreground">如何纠正：{m.correction}</p>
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
      )}
    </div>
  );
}
