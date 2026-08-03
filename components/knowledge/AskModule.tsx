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
  const href = `/learn/ask?kpId=${encodeURIComponent(kpId)}`;
  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col justify-center gap-4 p-6 sm:p-8">
      <AskModuleCard href={href} />
    </div>
  );
}

export function AskModuleCard({ href }: { href: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-background p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MessageCircleQuestion className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold">带着自己的题继续提问</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            作业、考题、课外练习都可以贴进来；会自动关联当前知识点。
          </p>
        </div>
      </div>
      <Link href={href} className="shrink-0 self-start sm:self-center">
        <Button>去习题讲解</Button>
      </Link>
    </div>
  );
}
