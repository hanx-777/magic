'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Streamdown } from 'streamdown';
import { AlertTriangle, Lightbulb, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { TopicRequestBox } from '@/components/topics/TopicRequestBox';
import { getModelRequestHeaders } from '@/lib/client/model-headers';
import { cn } from '@/lib/utils';

interface ExplainPayload {
  restate: string;
  topics: string[];
  approach: string;
  steps: Array<{ title: string; detail: string }>;
  checkYourself: string[];
  relatedKpIds: string[];
  confidence: 'high' | 'medium' | 'low';
  offTopic: boolean;
}

interface SolutionPayload {
  solution: string;
  answer: string;
  commonMistakes: string[];
}

const CONFIDENCE: Record<ExplainPayload['confidence'], { label: string; cls: string }> = {
  high: { label: '把握较大', cls: 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400' },
  medium: { label: '仅供参考', cls: 'bg-muted text-muted-foreground' },
  low: {
    label: '把握不大，务必核对',
    cls: 'bg-amber-500/20 text-amber-900 dark:text-amber-200',
  },
};

/**
 * 习题讲解工作区。
 *
 * 两层是**服务端**强制的：第一次调用拿不到最终答案，「看完整解答」是另一次
 * 请求。前端不做任何折叠式的假克制——那样答案早就在网络响应里了。
 */
export function AskWorkspace({
  kpId,
  history,
  solutionEnabled,
}: {
  kpId?: string;
  history: Array<{ id: string; question: string; createdAt: number }>;
  solutionEnabled: boolean;
}) {
  const [question, setQuestion] = useState('');
  const [myAttempt, setMyAttempt] = useState('');
  const [askId, setAskId] = useState<string | null>(null);
  const [explain, setExplain] = useState<ExplainPayload | null>(null);
  const [solution, setSolution] = useState<SolutionPayload | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [followUps, setFollowUps] = useState<Array<{ ask: string; payload: SolutionPayload }>>([]);
  const [busy, setBusy] = useState<null | 'explain' | 'solution' | 'followup'>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReveal, setConfirmReveal] = useState(false);

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/learn/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getModelRequestHeaders() },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error ?? '请求失败');
    return data;
  };

  const submit = async () => {
    setBusy('explain');
    setError(null);
    setExplain(null);
    setSolution(null);
    setFollowUps([]);
    setConfirmReveal(false);
    try {
      const data = await post({ action: 'new', question, myAttempt: myAttempt || undefined, kpId });
      setAskId(data.askId);
      setExplain(data.turn.payload);
      if (!data.persisted) setError('当前未启用身份，这次提问不会被保存。');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const reveal = async () => {
    if (!askId) return;
    setBusy('solution');
    setError(null);
    try {
      const data = await post({ action: 'solution', askId });
      setSolution(data.turn.payload);
      setConfirmReveal(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const askFollowUp = async () => {
    if (!askId || !followUp.trim()) return;
    setBusy('followup');
    setError(null);
    try {
      const data = await post({ action: 'followup', askId, followUp });
      setFollowUps((prev) => [...prev, { ask: followUp, payload: data.turn.payload }]);
      setFollowUp('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 sm:p-10">
      <div>
        <h1 className="text-xl font-semibold">习题讲解</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          把你卡住的题贴进来，先讲思路，需要时再看完整解答。
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border p-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="question">题目</Label>
          <Textarea
            id="question"
            className="min-h-32"
            maxLength={4000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="把题目原文贴进来。如果题目里有图或表格，请把关键信息用文字写清楚——本产品还不能读图。"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="attempt">我的思路（可选）</Label>
          <Textarea
            id="attempt"
            className="min-h-20"
            maxLength={2000}
            value={myAttempt}
            onChange={(e) => setMyAttempt(e.target.value)}
            placeholder="写一点你已经想到的，讲解会跳过你已经明白的部分。"
          />
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={submit} disabled={busy !== null || question.trim().length === 0}>
            <Send className="h-4 w-4" />
            {busy === 'explain' ? '讲解中…' : '讲讲这道题'}
          </Button>
        </div>
        {/* Said plainly rather than buried: the teacher can read these, and
            students should know that before they type. */}
        <p className="text-xs text-muted-foreground">
          你的提问会保存在班级记录里，老师可以看到。
        </p>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>

      {explain && (
        <div className="flex flex-col gap-4">
          {explain.offTopic && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
              这看起来不是一道学科习题。
            </p>
          )}

          <div className="flex flex-col gap-3 rounded-xl border p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={cn('shrink-0', CONFIDENCE[explain.confidence].cls)}>
                {CONFIDENCE[explain.confidence].label}
              </Badge>
              {explain.topics.map((t) => (
                <Badge key={t} variant="secondary">
                  {t}
                </Badge>
              ))}
            </div>

            <Field label="题目在问什么">{explain.restate}</Field>
            {explain.approach && <Field label="思路">{explain.approach}</Field>}

            {explain.steps.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-muted-foreground">该怎么做</p>
                <ol className="flex flex-col gap-2">
                  {explain.steps.map((s, i) => (
                    <li key={i} className="rounded-lg bg-muted/40 p-3 text-sm">
                      <p className="font-medium">{s.title}</p>
                      <p className="mt-0.5 text-muted-foreground">{s.detail}</p>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {explain.checkYourself.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">做完自己检查一下</p>
                <ul className="list-disc pl-5 text-sm text-muted-foreground">
                  {explain.checkYourself.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            <p className="flex items-start gap-1.5 border-t pt-3 text-xs text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              AI 讲解可能出错，请和老师或标准答案对照后再采信。
            </p>
          </div>

          {explain.relatedKpIds.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">班级里的相关知识点：</span>
              {explain.relatedKpIds.map((id) => (
                <Link key={id} href={`/learn/${id}`} className="text-primary hover:underline">
                  {id}
                </Link>
              ))}
            </div>
          ) : (
            // The moment of maximum felt need — turn it straight into queue
            // demand, using a topic string the model wrote.
            explain.topics.length > 0 && (
              <div className="flex flex-col gap-2 rounded-xl border border-dashed p-4">
                <p className="flex items-center gap-1.5 text-sm">
                  <Lightbulb className="h-4 w-4 text-primary" />
                  班级里还没有相关知识点 —— 想让老师讲讲「{explain.topics[0]}」吗？
                </p>
                <TopicRequestBox initialTopic={explain.topics[0]} compact />
              </div>
            )
          )}

          {askId && solutionEnabled && !solution && (
            <div className="flex flex-col gap-2 rounded-xl border p-4">
              {confirmReveal ? (
                <>
                  <p className="text-sm">
                    确定要看完整解答吗？先自己动手做一遍，收获会大很多。
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={reveal} disabled={busy !== null}>
                      {busy === 'solution' ? '生成中…' : '确定，看完整解答'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirmReveal(false)}>
                      我再想想
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start"
                  onClick={() => setConfirmReveal(true)}
                >
                  还是想不出来，看完整解答
                </Button>
              )}
            </div>
          )}

          {solution && <SolutionCard payload={solution} />}

          {askId && (
            <div className="flex flex-col gap-2">
              {followUps.map((f, i) => (
                <div key={i} className="flex flex-col gap-2">
                  <p className="text-sm font-medium">追问：{f.ask}</p>
                  <SolutionCard payload={f.payload} compact />
                </div>
              ))}
              <div className="flex gap-2">
                <Textarea
                  className="min-h-12"
                  maxLength={300}
                  value={followUp}
                  onChange={(e) => setFollowUp(e.target.value)}
                  placeholder="还有哪里没懂？（最多追问 2 次）"
                />
                <Button
                  variant="outline"
                  onClick={askFollowUp}
                  disabled={busy !== null || !followUp.trim()}
                >
                  {busy === 'followup' ? '思考中…' : '追问'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && !explain && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">我问过的</h2>
          <div className="flex flex-col gap-1.5">
            {history.map((h) => (
              <Link
                key={h.id}
                href={`/learn/ask/${h.id}`}
                className="truncate rounded-lg border px-3 py-2 text-sm hover:border-primary/40"
              >
                {h.question}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-sm">{children}</p>
    </div>
  );
}

function SolutionCard({ payload, compact }: { payload: SolutionPayload; compact?: boolean }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-5">
      {!compact && <p className="text-sm font-semibold">完整解答</p>}
      <div className="kp-markdown text-sm">
        <Streamdown>{payload.solution}</Streamdown>
      </div>
      {payload.answer && (
        <p className="rounded-lg bg-background px-3 py-2 text-sm">
          <span className="font-medium">最终答案：</span>
          {payload.answer}
        </p>
      )}
      {payload.commonMistakes.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">常见错误</p>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {payload.commonMistakes.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
