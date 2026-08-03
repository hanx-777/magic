import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import {
  listHotTopics,
  listQuestions,
  listStudentQuestionStats,
  listStudioDifficultKnowledgePoints,
  listStudioErrorTypes,
  questionSummary,
  studioQuestionSummary,
} from "@/lib/explain/analytics";
import { QuestionStream } from "./client";

export const dynamic = "force-dynamic";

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
  const studio = studioQuestionSummary();
  const studioErrors = listStudioErrorTypes();
  const difficultKps = listStudioDifficultKnowledgePoints();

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
              学生自己带来的题目，共 {summary.total} 条 · 最近 7 天{" "}
              {summary.recent7d} 条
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

        {studio.total > 0 && (
          <section className="flex flex-col gap-3 border-y py-4">
            <div>
              <h2 className="text-sm font-semibold">交互式讲题成效</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                共 {studio.total} 次学习会话
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric
                label="答案前本地通过率"
                value={formatPercent(studio.localPassRate)}
                detail={`${studio.localPassed}/${studio.total} 次 · 浏览器公开测试通过，不等同服务端判题`}
              />
              <Metric
                label="流程完成率"
                value={formatPercent(studio.completionRate)}
                detail={`${studio.completed}/${studio.total} 次完成学习回顾`}
              />
              <Metric
                label="完整解答查看率"
                value={formatPercent(studio.solutionRevealRate)}
                detail={`${studio.solutionRevealed}/${studio.total} 次查看完整解答`}
              />
              <Metric
                label="平均提示层数"
                value={studio.averageHintLevel.toFixed(1)}
                detail="按每次会话已解锁的最高提示层数平均"
              />
            </div>
          </section>
        )}

        <QuestionStream
          hot={hot}
          questions={questions}
          perStudent={perStudent}
          total={summary.total}
          studioErrors={studioErrors}
          difficultKps={difficultKps}
        />
      </div>
    </>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="border-l-2 border-primary/40 pl-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{detail}</p>
    </div>
  );
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "ok" | "warn";
}) {
  return (
    <div
      className={
        tone === "warn"
          ? "rounded-xl bg-amber-500/15 px-4 py-3"
          : "rounded-xl bg-emerald-600/10 px-4 py-3"
      }
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
