import type { DiagramConfig } from "@/lib/types/widgets";

/**
 * Pure layout math for DiagramView. The content supplies nodes and edges;
 * this module supplies stable positions and orthogonal routes that never
 * enter a node's interior.
 */

export const NODE_WIDTH = 176;
export const NODE_HEIGHT = 64;
export const GAP_X = 40;
export const GAP_Y = 56;
export const ROUTE_PADDING = 16;
export const ROUTE_LANE_GAP = 32;

export interface NodeRect {
  x: number;
  y: number;
  level: number;
}

export interface DiagramPoint {
  x: number;
  y: number;
}

export type DiagramEdgeKind = "forward" | "same-level" | "backward";

export interface DiagramEdgeRoute {
  edgeId: string;
  kind: DiagramEdgeKind;
  points: DiagramPoint[];
  /** Present for the legacy right-side curve used by same-level/backward edges. */
  controlX?: number;
  /** Same-level curves use a small vertical bow so equal-height edges stay visible. */
  controlY?: number;
  labelPosition?: DiagramPoint;
}

export interface DiagramLayout {
  width: number;
  height: number;
  positions: Map<string, NodeRect>;
  routes: Map<string, DiagramEdgeRoute>;
}

interface LevelInfo {
  levels: string[][];
  levelById: Map<string, number>;
}

/**
 * BFS levels from root nodes (no incoming edge); cycles/unreachable nodes
 * land in one trailing level. Unknown edge endpoints are ignored so malformed
 * content cannot create phantom nodes in the rendered graph.
 */
function computeLevels(config: DiagramConfig): LevelInfo {
  const nodeIds = new Set(config.nodes.map((node) => node.id));
  const validEdges = config.edges.filter(
    (edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to),
  );
  const hasIncoming = new Set(validEdges.map((edge) => edge.to));
  const outgoing = new Map<string, string[]>();

  for (const edge of validEdges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  const roots = config.nodes
    .filter((node) => !hasIncoming.has(node.id))
    .map((node) => node.id);
  const levels: string[][] = [];
  const visited = new Set<string>();
  let frontier =
    roots.length > 0 ? roots : config.nodes.slice(0, 1).map((node) => node.id);

  while (frontier.length > 0) {
    const level = frontier.filter((id) => !visited.has(id) && nodeIds.has(id));
    if (level.length === 0) break;
    levels.push(level);
    level.forEach((id) => visited.add(id));
    frontier = level
      .flatMap((id) => outgoing.get(id) ?? [])
      .filter((id) => !visited.has(id) && nodeIds.has(id));
  }

  const remaining = config.nodes
    .map((node) => node.id)
    .filter((id) => !visited.has(id));
  if (remaining.length > 0) levels.push(remaining);

  const levelById = new Map<string, number>();
  levels.forEach((level, levelIndex) => {
    level.forEach((id) => levelById.set(id, levelIndex));
  });

  return { levels, levelById };
}

function validEdges(config: DiagramConfig): DiagramConfig["edges"] {
  const nodeIds = new Set(config.nodes.map((node) => node.id));
  return config.edges.filter(
    (edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to),
  );
}

function centerX(rect: NodeRect): number {
  return rect.x + NODE_WIDTH / 2;
}

function bottomY(rect: NodeRect): number {
  return rect.y + NODE_HEIGHT;
}

function topPoint(rect: NodeRect): DiagramPoint {
  return { x: centerX(rect), y: rect.y };
}

function bottomPoint(rect: NodeRect): DiagramPoint {
  return { x: centerX(rect), y: bottomY(rect) };
}

function rightPoint(rect: NodeRect): DiagramPoint {
  return { x: rect.x + NODE_WIDTH, y: rect.y + NODE_HEIGHT / 2 };
}

/**
 * Computes a fixed-size layered graph plus explicit routes. Adjacent-level
 * edges use the gap between rows. Same-level and backward edges keep the
 * original right-side curve style; separate control points prevent multiple
 * return edges from being painted on top of one another.
 */
export function computeLayout(config: DiagramConfig): DiagramLayout {
  const { levels, levelById } = computeLevels(config);
  const edges = validEdges(config);
  const maxPerLevel = Math.max(1, ...levels.map((level) => level.length));
  const baseWidth = maxPerLevel * NODE_WIDTH + (maxPerLevel - 1) * GAP_X;
  const levelY: number[] = [];
  levels.forEach((_, levelIndex) => {
    levelY[levelIndex] = levelIndex * (NODE_HEIGHT + GAP_Y);
  });

  const positions = new Map<string, NodeRect>();
  levels.forEach((level, levelIndex) => {
    const rowWidth = level.length * NODE_WIDTH + (level.length - 1) * GAP_X;
    const offsetX = (baseWidth - rowWidth) / 2;
    level.forEach((id, index) => {
      positions.set(id, {
        x: offsetX + index * (NODE_WIDTH + GAP_X),
        y: levelY[levelIndex],
        level: levelIndex,
      });
    });
  });

  const sideRoutedEdges = edges.filter((edge) => {
    const fromLevel = levelById.get(edge.from);
    const toLevel = levelById.get(edge.to);
    return (
      fromLevel !== undefined &&
      toLevel !== undefined &&
      (toLevel < fromLevel || toLevel > fromLevel + 1)
    );
  });
  const sideRouteStart = baseWidth + ROUTE_PADDING;
  let width =
    sideRoutedEdges.length > 0
      ? sideRouteStart + sideRoutedEdges.length * ROUTE_LANE_GAP
      : baseWidth;

  const routes = new Map<string, DiagramEdgeRoute>();
  let sideRouteIndex = 0;

  for (const edge of edges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    const fromLevel = levelById.get(edge.from);
    const toLevel = levelById.get(edge.to);
    if (!from || !to || fromLevel === undefined || toLevel === undefined) {
      continue;
    }

    if (fromLevel === toLevel) {
      const source = rightPoint(from);
      const target = rightPoint(to);
      const controlX =
        Math.max(source.x, target.x) +
        Math.max(40, Math.abs(target.y - source.y) / 2);
      width = Math.max(width, controlX + ROUTE_PADDING);
      const controlY =
        Math.max(source.y, target.y) + NODE_HEIGHT / 2 + ROUTE_PADDING;
      routes.set(edge.id, {
        edgeId: edge.id,
        kind: "same-level",
        points: [source, target],
        controlX,
        controlY,
        labelPosition: edge.label ? { x: controlX, y: controlY } : undefined,
      });
      continue;
    }

    if (toLevel === fromLevel + 1) {
      const source = bottomPoint(from);
      const target = topPoint(to);
      const laneY = bottomY(from) + GAP_Y / 2;
      routes.set(edge.id, {
        edgeId: edge.id,
        kind: "forward",
        points: [
          source,
          { x: source.x, y: laneY },
          { x: target.x, y: laneY },
          target,
        ],
        labelPosition: edge.label
          ? { x: (source.x + target.x) / 2, y: laneY }
          : undefined,
      });
      continue;
    }

    const laneX = sideRouteStart + sideRouteIndex * ROUTE_LANE_GAP;
    sideRouteIndex += 1;
    width = Math.max(width, laneX + ROUTE_PADDING);
    if (toLevel < fromLevel) {
      const source = rightPoint(from);
      const target = rightPoint(to);
      routes.set(edge.id, {
        edgeId: edge.id,
        kind: "backward",
        points: [source, target],
        controlX: laneX,
        labelPosition: edge.label
          ? { x: laneX, y: (source.y + target.y) / 2 }
          : undefined,
      });
    } else {
      const source = bottomPoint(from);
      const target = topPoint(to);
      const sourceLaneY = bottomY(from) + ROUTE_PADDING;
      const targetLaneY = Math.max(0, to.y - ROUTE_PADDING);
      routes.set(edge.id, {
        edgeId: edge.id,
        kind: "forward",
        points: [
          source,
          { x: source.x, y: sourceLaneY },
          { x: laneX, y: sourceLaneY },
          { x: laneX, y: targetLaneY },
          { x: target.x, y: targetLaneY },
          target,
        ],
        labelPosition: edge.label
          ? { x: laneX, y: (sourceLaneY + targetLaneY) / 2 }
          : undefined,
      });
    }
  }

  const lastLevel = levels.length - 1;
  const lastLevelY = levelY[lastLevel] ?? 0;
  const nodeHeight = lastLevelY + NODE_HEIGHT;
  const routeHeight = Math.max(
    0,
    ...[...routes.values()].flatMap((route) => [
      ...route.points.map((point) => point.y),
      ...(route.controlY === undefined ? [] : [route.controlY]),
    ]),
  );
  const height = Math.max(nodeHeight, routeHeight);

  return { width, height, positions, routes };
}
