import Link from 'next/link';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import {
  listHotTopics,
  listQuestions,
  listStudentQuestionStats,
  questionSummary,
} from '@/lib/explain/analytics';
import { QuestionStream } from './client';

export const dynamic = 'force-dynamic';

/**
 * 学生提问流。
 *
 * 这是产品里信息量最高的一页：班级真实的困惑，没有被选择题的选项预先框定。
 * 它同时也是「作业代做」唯一可见的地方 —— 见「只看讲解 / 看了完整解答」
 * 那一对数字。设计上不做技术封锁，因为封锁只会把行为赶到老师完全看不见的
 * 聊天机器人里；这里选择让它可见。
 */
export default async function QuestionsPage() {
  const summary = questionSummary();
  const hot = listHotTopics(15);
  const questions = listQuestions();
  const perStudent = listStudentQuestionStats();

  return (
    <>
      <SiteHeader>
        <span className="text-sm text-muted-foreground">学生提问</span>
      </SiteHeader>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6 sm:p-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">学生提问</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              学生自己带来的题目，共 {summary.total} 条 · 最近 7 天 {summary.recent7d} 条
            </p>
          </div>
          <div className="flex gap-2">
            <Link href="/teach/requests">
              <Button variant="outline" size="sm">
                点播队列
              </Button>
            </Link>
            <Link href="/teach/class">
              <Button variant="outline" size="sm">
                返回学情
              </Button>
            </Link>
          </div>
        </div>

        {summary.total > 0 && (
          <div className="flex flex-wrap gap-3">
            <Stat label="只看讲解" value={summary.explainOnly} tone="ok" />
            <Stat label="看了完整解答" value={summary.revealed} tone="warn" />
          </div>
        )}

        <QuestionStream
          hot={hot}
          questions={questions}
          perStudent={perStudent}
          total={summary.total}
        />
      </div>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: 'ok' | 'warn' }) {
  return (
    <div
      className={
        tone === 'warn'
          ? 'rounded-xl bg-amber-500/15 px-4 py-3'
          : 'rounded-xl bg-emerald-600/10 px-4 py-3'
      }
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
