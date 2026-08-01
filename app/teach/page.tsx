'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { produce } from 'immer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TeachPreview } from '@/components/teach/TeachPreview';
import { SiteHeader } from '@/components/site-header';
import { knowledgePointSchema } from '@/lib/kp/schema';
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

  // Lets any nested editor mutate `draft` with a plain-looking recipe
  // (`kp.explanation[i].markdown = text`) instead of hand-written spreads
  // through nested arrays/objects, while still producing a fresh, immutable
  // KnowledgePoint for React to re-render from.
  const updateDraft = useCallback((recipe: (kp: KnowledgePoint) => void) => {
    setDraft((prev) => (prev ? produce(prev, recipe) : prev));
  }, []);

  // Client-side gate before publish is even attempted — catches e.g. a field
  // emptied out mid-edit with instant feedback instead of a round trip to
  // /api/kp/publish, which re-validates the same schema server-side anyway.
  const validation = useMemo(() => (draft ? knowledgePointSchema.safeParse(draft) : null), [draft]);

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
    if (!draft || validation?.success === false) return;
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
      <>
        <SiteHeader>
          <div className="flex items-center gap-3 text-sm">
            <Link href="/teach/class" className="text-muted-foreground hover:text-foreground">
              学情
            </Link>
            <Link href="/teach/roster" className="text-muted-foreground hover:text-foreground">
              花名册
            </Link>
          </div>
        </SiteHeader>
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
      </>
    );
  }

  if (phase === 'published') {
    return (
      <>
        <SiteHeader />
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
      </>
    );
  }

  // preview / publishing — draft should be set at this point (set right
  // before this phase is entered); bail defensively rather than crash if not.
  if (!draft) return null;

  return (
    <TeachPreview
      draft={draft}
      onDraftChange={updateDraft}
      error={error}
      validationError={
        validation?.success === false ? (validation.error.issues[0]?.message ?? '内容有误，无法发布') : null
      }
      onRegenerate={() => setPhase('input')}
      onPublish={handlePublish}
      publishing={phase === 'publishing'}
    />
  );
}
