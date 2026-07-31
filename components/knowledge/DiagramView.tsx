'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { DiagramConfig, DiagramNode } from '@/lib/types/widgets';

/**
 * Native React rendering of DiagramConfig — deliberately not LLM-generated
 * HTML in a sandboxed iframe (OpenMAIC's original diagram-content design).
 * The LLM only ever produces the node/edge data; layout and rendering are
 * fixed code, so the visualization inherits the app's theme and never
 * varies in quality between requests.
 *
 * Layout: nodes are grouped into levels by BFS depth from root nodes (no
 * incoming edge), rendered as rows top-to-bottom. This is not a general
 * graph-layout algorithm — it is enough for the linear/branching flowcharts
 * a knowledge-point explanation needs (e.g. an algorithm's decision steps),
 * not for arbitrary dense graphs.
 */
export function DiagramView({ config }: { config: DiagramConfig }) {
  const levels = useMemo(() => computeLevels(config), [config]);
  const hasRevealOrder = (config.revealOrder?.length ?? 0) > 0;
  const [revealCount, setRevealCount] = useState(hasRevealOrder ? 1 : config.nodes.length);

  const revealedIds = useMemo(() => {
    if (!hasRevealOrder) return new Set(config.nodes.map((n) => n.id));
    return new Set(config.revealOrder!.slice(0, revealCount));
  }, [config.nodes, config.revealOrder, hasRevealOrder, revealCount]);

  const nodeById = useMemo(() => new Map(config.nodes.map((n) => [n.id, n])), [config.nodes]);

  return (
    <div className="flex flex-col gap-4" id="kp-diagram">
      <p className="text-sm text-muted-foreground">{config.description}</p>

      <div className="flex flex-col items-stretch gap-6 rounded-xl border bg-card/50 p-6">
        {levels.map((level, i) => (
          <div key={i} className="flex flex-wrap items-center justify-center gap-4">
            {level.map((nodeId) => {
              const node = nodeById.get(nodeId);
              if (!node || !revealedIds.has(nodeId)) return null;
              return <DiagramNodeBox key={nodeId} node={node} />;
            })}
          </div>
        ))}
      </div>

      {config.edges.some((e) => e.label) && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {config.edges
            .filter((e) => e.label && revealedIds.has(e.from) && revealedIds.has(e.to))
            .map((e) => (
              <li key={e.id}>
                {nodeById.get(e.from)?.label} → {nodeById.get(e.to)?.label}: {e.label}
              </li>
            ))}
        </ul>
      )}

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
      className={`rounded-lg border px-4 py-2 text-center text-sm shadow-sm ${NODE_TYPE_CLASS[node.type ?? 'default']}`}
      title={node.details}
    >
      <div className="font-medium">{node.label}</div>
      {node.details && <div className="mt-0.5 text-xs text-muted-foreground">{node.details}</div>}
    </div>
  );
}

/** BFS levels from root nodes (no incoming edge); cycles/unreachable nodes land in one trailing level. */
function computeLevels(config: DiagramConfig): string[][] {
  const hasIncoming = new Set(config.edges.map((e) => e.to));
  const outgoing = new Map<string, string[]>();
  for (const edge of config.edges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  const roots = config.nodes.filter((n) => !hasIncoming.has(n.id)).map((n) => n.id);
  const levels: string[][] = [];
  const visited = new Set<string>();
  let frontier = roots.length > 0 ? roots : config.nodes.slice(0, 1).map((n) => n.id);

  while (frontier.length > 0) {
    const level = frontier.filter((id) => !visited.has(id));
    if (level.length === 0) break;
    levels.push(level);
    level.forEach((id) => visited.add(id));
    frontier = level.flatMap((id) => outgoing.get(id) ?? []).filter((id) => !visited.has(id));
  }

  const remaining = config.nodes.map((n) => n.id).filter((id) => !visited.has(id));
  if (remaining.length > 0) levels.push(remaining);

  return levels;
}
