'use client';

import Link from 'next/link';
import { MessageCircleQuestion } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * 知识点页里的「习题讲解」入口。
 *
 * 它比一个普通链接多做一件事：把当前 kpId 带过去。教师因此能看到「学生卡住
 * 时站在教学大纲的哪一页」—— 一个独立的 /learn/ask 页面产生不了这个信号。
 */
export function AskModule({ kpId }: { kpId: string }) {
  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col justify-center gap-4 p-6 sm:p-8">
      <div className="flex flex-col gap-3 rounded-xl border p-6">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MessageCircleQuestion className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-base font-semibold">有别的题卡住了？</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            作业、考题、课外练习都可以贴进来。先讲思路，需要时再看完整解答。
          </p>
        </div>
        <Link href={`/learn/ask?kpId=${encodeURIComponent(kpId)}`} className="self-start">
          <Button>去习题讲解</Button>
        </Link>
        <p className="text-xs text-muted-foreground">
          这里问的是你自己带来的题；本页的编程练习仍然在「编程练习」模块里。
        </p>
      </div>
    </div>
  );
}
