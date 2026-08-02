import type { DiagramConfig } from '@/lib/types/widgets';

/**
 * Pure layout math for DiagramView (components/knowledge/DiagramView.tsx),
 * split out so it's testable without pulling in React/JSX — mirrors
 * lib/lecture/generation/assemble.ts's split of "the model supplies content,
 * fixed code supplies mechanics".
 */

export const NODE_WIDTH = 176;
export const NODE_HEIGHT = 64;
export const GAP_X = 40;
export const GAP_Y = 56;

export interface NodeRect {
  x: number;
  y: number;
  level: number;
}

export interface DiagramLayout {
  width: number;
  height: number;
  positions: Map<string, NodeRect>;
}

/**
 * BFS levels from root nodes (no incoming edge); cycles/unreachable nodes
 * land in one trailing level. Then assigns each node a fixed (x, y) grid
 * position, each level horizontally centered.
 *
 * A fixed grid (rather than a flexbox row) is what makes drawing real SVG
 * connector lines between nodes tractable without a full graph-layout
 * library. This is not a general graph-layout algorithm — it is enough for
 * the linear/branching flowcharts a knowledge-point explanation needs, not
 * for arbitrary dense graphs.
 */
export function computeLayout(config: DiagramConfig): DiagramLayout {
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

  const maxPerLevel = Math.max(1, ...levels.map((l) => l.length));
  const width = maxPerLevel * NODE_WIDTH + (maxPerLevel - 1) * GAP_X;
  const height = levels.length * NODE_HEIGHT + Math.max(0, levels.length - 1) * GAP_Y;

  const positions = new Map<string, NodeRect>();
  levels.forEach((level, levelIndex) => {
    const rowWidth = level.length * NODE_WIDTH + (level.length - 1) * GAP_X;
    const offsetX = (width - rowWidth) / 2;
    level.forEach((id, i) => {
      positions.set(id, {
        x: offsetX + i * (NODE_WIDTH + GAP_X),
        y: levelIndex * (NODE_HEIGHT + GAP_Y),
        level: levelIndex,
      });
    });
  });

  return { width, height, positions };
}
