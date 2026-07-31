'use client';

/**
 * Temporary Phase-2 verification route: proves submit -> execute -> judge ->
 * display end to end with a real knowledge point. Not part of the product —
 * Phase 4 replaces this with app/learn/[kpId]/page.tsx, at which point this
 * route is deleted.
 */

import { PyodideRunner } from '@/components/code-judge/PyodideRunner';
import { TWO_STACK_QUEUE_EXERCISE } from '@/lib/code-judge/fixtures/two-stack-queue';

export default function CodeJudgeSpikePage() {
  return (
    <div className="mx-auto max-w-2xl p-8">
      <h1 className="mb-4 text-xl font-semibold">两个栈实现队列</h1>
      <PyodideRunner exercise={TWO_STACK_QUEUE_EXERCISE} />
    </div>
  );
}
