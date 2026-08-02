'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { DiagramConfig, DiagramNode } from '@/lib/types/widgets';
import { computeLayout, NODE_HEIGHT, NODE_WIDTH, type NodeRect } from '@/lib/diagram/layout';

/**
 * Native React rendering of DiagramConfig — deliberately not LLM-generated
 * HTML in a sandboxed iframe (OpenMAIC's original diagram-content design).
 * The LLM only ever produces the node/edge data; layout and rendering are
 * fixed code, so the visualization inherits the app's theme and never
 * varies in quality between requests.
 *
 * Layout: nodes are grouped into levels by BFS depth from root nodes (no
 * incoming edge), and placed on a FIXED grid (uniform node size, computed
 * pixel positions) rather than a flexbox row — a fixed grid is what makes
 * drawing real SVG connector lines between nodes tractable without a full
 * graph-layout library. This is not a general graph-layout algorithm — it
 * is enough for the linear/branching flowcharts a knowledge-point
 * explanation needs (e.g. an algorithm's decision steps), not for arbitrary
 * dense graphs; a same-level or backward edge gets a side-arcing curve
 * rather than true orthogonal routing.
 *
 * Reveal-order nodes keep their grid slot and fade in rather than being
 * removed from the layout — otherwise a still-hidden node's row would
 * shrink and re-center as later nodes appear, and every edge touching it
 * would have to be recomputed on each reveal step instead of once.
 */
export function DiagramView({ config }: { config: DiagramConfig }) {
  const layout = useMemo(() => computeLayout(config), [config]);
  const hasRevealOrder = (config.revealOrder?.length ?? 0) > 0;
  const [revealCount, setRevealCount] = useState(hasRevealOrder ? 1 : config.nodes.length);

  const revealedIds = useMemo(() => {
    if (!hasRevealOrder) return new Set(config.nodes.map((n) => n.id));
    return new Set(config.revealOrder!.slice(0, revealCount));
  }, [config.nodes, config.revealOrder, hasRevealOrder, revealCount]);

  return (
    <div className="flex flex-col gap-4" id="kp-diagram">
      <p className="text-sm text-muted-foreground">{config.description}</p>

      <div className="overflow-x-auto rounded-xl border bg-card/50 p-6">
        <div
          className="relative mx-auto"
          style={{ width: layout.width, height: layout.height }}
        >
          <svg
            className="absolute inset-0"
            width={layout.width}
            height={layout.height}
            aria-hidden
          >
            <defs>
              <marker
                id="kp-diagram-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" className="fill-muted-foreground/50" />
              </marker>
            </defs>
            {config.edges
              .filter((e) => revealedIds.has(e.from) && revealedIds.has(e.to))
              .map((e) => {
                const from = layout.positions.get(e.from);
                const to = layout.positions.get(e.to);
                if (!from || !to) return null;
                return <DiagramEdgeLine key={e.id} from={from} to={to} label={e.label} />;
              })}
          </svg>

          {config.nodes.map((node) => {
            const pos = layout.positions.get(node.id);
            if (!pos) return null;
            return (
              <div
                key={node.id}
                className="absolute transition-opacity duration-300"
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                  opacity: revealedIds.has(node.id) ? 1 : 0,
                }}
              >
                <DiagramNodeBox node={node} />
              </div>
            );
          })}
        </div>
      </div>

      {hasRevealOrder && revealCount < config.revealOrder!.length && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setRevealCount((n) => n + 1)}
        >
          下一步 ({revealCount}/{config.revealOrder!.length})
        </Button>
      )}
    </div>
  );
}

const NODE_TYPE_CLASS: Record<NonNullable<DiagramNode['type']>, string> = {
  default: 'border-border bg-card',
  start: 'border-emerald-600/40 bg-emerald-600/5',
  end: 'border-red-600/40 bg-red-600/5',
  decision: 'border-amber-600/40 bg-amber-600/5',
};

function DiagramNodeBox({ node }: { node: DiagramNode }) {
  return (
    <div
      className={`flex h-full w-full flex-col items-center justify-center rounded-lg border px-3 py-2 text-center text-sm shadow-sm ${NODE_TYPE_CLASS[node.type ?? 'default']}`}
      title={node.details}
    >
      <div className="line-clamp-2 font-medium">{node.label}</div>
      {node.details && <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{node.details}</div>}
    </div>
  );
}

/**
 * Straight line for the common forward-flow case (child is in a strictly
 * later level); a side-arcing curve for a same-level or backward edge, so
 * it doesn't just draw a line straight through the intervening node boxes.
 */
function DiagramEdgeLine({ from, to, label }: { from: NodeRect; to: NodeRect; label?: string }) {
  const forward = to.level > from.level;
  let path: string;
  let midX: number;
  let midY: number;

  if (forward) {
    const x1 = from.x + NODE_WIDTH / 2;
    const y1 = from.y + NODE_HEIGHT;
    const x2 = to.x + NODE_WIDTH / 2;
    const y2 = to.y;
    path = `M ${x1} ${y1} L ${x2} ${y2}`;
    midX = (x1 + x2) / 2;
    midY = (y1 + y2) / 2;
  } else {
    // Same-level or backward: arc out to the right of both boxes so the
    // curve doesn't cut through whatever sits between them.
    const x1 = from.x + NODE_WIDTH;
    const y1 = from.y + NODE_HEIGHT / 2;
    const x2 = to.x + NODE_WIDTH;
    const y2 = to.y + NODE_HEIGHT / 2;
    const bow = Math.max(40, Math.abs(y2 - y1) / 2);
    const cx = Math.max(x1, x2) + bow;
    path = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
    midX = cx;
    midY = (y1 + y2) / 2;
  }

  return (
    <g>
      <path
        d={path}
        className="fill-none stroke-muted-foreground/50"
        strokeWidth={1.5}
        markerEnd="url(#kp-diagram-arrow)"
      />
      {label && (
        <g>
          <rect
            x={midX - label.length * 3.2 - 4}
            y={midY - 9}
            width={label.length * 6.4 + 8}
            height={16}
            rx={4}
            className="fill-card"
          />
          <text
            x={midX}
            y={midY + 3}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {label}
          </text>
        </g>
      )}
    </g>
  );
}
