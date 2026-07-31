import { Streamdown } from 'streamdown';
import { Lightbulb, AlertTriangle, HelpCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ExplanationBlock } from '@/lib/kp/types';

const CALLOUT_STYLE: Record<
  Extract<ExplanationBlock, { kind: 'callout' }>['tone'],
  { icon: typeof Lightbulb; className: string }
> = {
  tip: { icon: Lightbulb, className: 'border-primary/30 bg-primary/5' },
  warning: { icon: AlertTriangle, className: 'border-amber-600/30 bg-amber-600/5' },
  misconception: { icon: HelpCircle, className: 'border-red-600/30 bg-red-600/5' },
};

export function ExplanationBlocks({ blocks }: { blocks: ExplanationBlock[] }) {
  return (
    <div className="flex flex-col gap-4" id="kp-explanation">
      {blocks.map((block) => {
        if (block.kind === 'prose') {
          return (
            <div key={block.id} id={`kp-${block.id}`} className="prose prose-sm max-w-none dark:prose-invert">
              <Streamdown>{block.markdown}</Streamdown>
            </div>
          );
        }
        if (block.kind === 'example') {
          return (
            <div key={block.id} id={`kp-${block.id}`} className="rounded-lg border bg-card/50 p-4">
              <p className="mb-2 text-sm font-medium">{block.title}</p>
              <div className="prose prose-sm max-w-none dark:prose-invert">
                <Streamdown>{block.markdown}</Streamdown>
              </div>
            </div>
          );
        }
        const { icon: Icon, className } = CALLOUT_STYLE[block.tone];
        return (
          <div
            key={block.id}
            id={`kp-${block.id}`}
            className={cn('flex gap-2.5 rounded-lg border p-3', className)}
          >
            <Icon className="h-4 w-4 shrink-0 translate-y-0.5" />
            <div className="prose prose-sm max-w-none dark:prose-invert">
              <Streamdown>{block.markdown}</Streamdown>
            </div>
          </div>
        );
      })}
    </div>
  );
}
