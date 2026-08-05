"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { DiagramConfig, DiagramNode } from "@/lib/types/widgets";
import {
  computeLayout,
  NODE_HEIGHT,
  NODE_WIDTH,
  type DiagramEdgeRoute,
} from "@/lib/diagram/layout";

/**
 * Native React rendering of DiagramConfig — deliberately not LLM-generated
 * HTML in a sandboxed iframe (OpenMAIC's original diagram-content design).
 * The LLM only ever produces the node/edge data; layout and rendering are
 * fixed code, so the visualization inherits the app's theme and never
 * varies in quality between requests.
 *
 * Layout: nodes are grouped into levels by BFS depth from root nodes (no
 * incoming edge), and placed on a fixed grid. Forward edges use the original
 * straight connectors; same-level and backward edges use the original
 * right-side curves with stable control points from the layout module.
 *
 * Reveal-order nodes keep their grid slot and fade in rather than being
 * removed from the layout — otherwise a still-hidden node's row would
 * shrink and re-center as later nodes appear, and every edge touching it
 * would have to be recomputed on each reveal step instead of once.
 */
export function DiagramView({ config }: { config: DiagramConfig }) {
  const layout = useMemo(() => computeLayout(config), [config]);
  const hasRevealOrder = (config.revealOrder?.length ?? 0) > 0;
  const [revealCount, setRevealCount] = useState(
    hasRevealOrder ? 1 : config.nodes.length,
  );

  const revealedIds = useMemo(() => {
    if (!hasRevealOrder) return new Set(config.nodes.map((n) => n.id));
    return new Set(config.revealOrder!.slice(0, revealCount));
  }, [config.nodes, config.revealOrder, hasRevealOrder, revealCount]);

  return (
    <div className="flex flex-col gap-4" id="kp-diagram">
      <p className="text-sm text-muted-foreground">{config.description}</p>

      <div
        className="max-w-full overflow-x-auto rounded-xl border bg-card/50 p-6"
        data-testid="kp-diagram-viewport"
      >
        <div
          className="relative mx-auto overflow-visible"
          style={{ width: layout.width, height: layout.height }}
          data-testid="kp-diagram-canvas"
        >
          <svg
            className="absolute inset-0 overflow-visible"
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
                <path
                  d="M 0 0 L 10 5 L 0 10 z"
                  className="fill-muted-foreground/50"
                />
              </marker>
            </defs>
            {config.edges
              .filter((e) => revealedIds.has(e.from) && revealedIds.has(e.to))
              .map((e) => {
                const route = layout.routes.get(e.id);
                if (!route) return null;
                const from = layout.positions.get(e.from);
                const to = layout.positions.get(e.to);
                if (!from || !to) return null;
                return (
                  <DiagramEdgeLine key={e.id} route={route} label={e.label} />
                );
              })}
          </svg>

          {config.nodes.map((node) => {
            const pos = layout.positions.get(node.id);
            if (!pos) return null;
            return (
              <div
                key={node.id}
                className="absolute z-10 transition-opacity duration-300"
                data-node-id={node.id}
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

const NODE_TYPE_CLASS: Record<NonNullable<DiagramNode["type"]>, string> = {
  default: "border-border bg-card",
  start: "border-emerald-600/40 bg-emerald-600/5",
  end: "border-red-600/40 bg-red-600/5",
  decision: "border-amber-600/40 bg-amber-600/5",
};

function DiagramNodeBox({ node }: { node: DiagramNode }) {
  return (
    <div
      className={`flex h-full w-full flex-col items-center justify-center rounded-lg border px-3 py-2 text-center text-sm shadow-sm ${NODE_TYPE_CLASS[node.type ?? "default"]}`}
      title={node.details}
    >
      <div className="line-clamp-2 font-medium">{node.label}</div>
      {node.details && (
        <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
          {node.details}
        </div>
      )}
    </div>
  );
}

/**
 * Render a route produced by the pure layout module. Curved routes retain the
 * original visual language while their control points remain deterministic.
 */
function DiagramEdgeLine({
  route,
  label,
}: {
  route: DiagramEdgeRoute;
  label?: string;
}) {
  const isCurve = route.controlX !== undefined;
  const path = isCurve
    ? `M ${route.points[0].x} ${route.points[0].y} C ${route.controlX} ${route.controlY ?? route.points[0].y}, ${route.controlX} ${route.controlY ?? route.points[1].y}, ${route.points[1].x} ${route.points[1].y}`
    : route.points
        .filter(
          (point, index) =>
            index === 0 ||
            point.x !== route.points[index - 1].x ||
            point.y !== route.points[index - 1].y,
        )
        .map(
          (point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`,
        )
        .join(" ");
  const labelPosition = route.labelPosition;

  return (
    <g>
      <path
        d={path}
        className="fill-none stroke-muted-foreground/50"
        strokeWidth={1.5}
        markerEnd="url(#kp-diagram-arrow)"
        data-edge-id={route.edgeId}
        data-edge-kind={route.kind}
      />
      {label && labelPosition && (
        <g>
          <rect
            x={labelPosition.x - label.length * 3.2 - 4}
            y={labelPosition.y - 9}
            width={label.length * 6.4 + 8}
            height={16}
            rx={4}
            className="fill-card"
          />
          <text
            x={labelPosition.x}
            y={labelPosition.y + 3}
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
