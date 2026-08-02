import { describe, expect, it } from 'vitest';
import { computeLayout, GAP_X, GAP_Y, NODE_HEIGHT, NODE_WIDTH } from '@/lib/diagram/layout';
import type { DiagramConfig } from '@/lib/types/widgets';

/**
 * DiagramView used to render edges as a text list below the nodes with no
 * actual connecting lines (DELIVERY.md known gap 13). Drawing real SVG
 * lines needs deterministic pixel positions, which needs a fixed grid
 * instead of the previous flexbox-wrap layout — this pins that grid math
 * independent of the component/SVG rendering itself.
 */

function config(overrides: Partial<DiagramConfig> = {}): DiagramConfig {
  return {
    type: 'diagram',
    diagramType: 'flowchart',
    description: 'test',
    nodes: [],
    edges: [],
    ...overrides,
  };
}

describe('computeLayout', () => {
  it('puts a single root node in level 0 at the origin', () => {
    const layout = computeLayout(config({ nodes: [{ id: 'a', label: 'A' }] }));
    expect(layout.positions.get('a')).toMatchObject({ x: 0, y: 0, level: 0 });
    expect(layout.width).toBe(NODE_WIDTH);
    expect(layout.height).toBe(NODE_HEIGHT);
  });

  it('places a linear chain in successive levels, one per row', () => {
    const layout = computeLayout(
      config({
        nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }],
        edges: [
          { id: 'e1', from: 'a', to: 'b' },
          { id: 'e2', from: 'b', to: 'c' },
        ],
      }),
    );
    expect(layout.positions.get('a')?.level).toBe(0);
    expect(layout.positions.get('b')?.level).toBe(1);
    expect(layout.positions.get('c')?.level).toBe(2);
    expect(layout.height).toBe(3 * NODE_HEIGHT + 2 * GAP_Y);
    // A linear chain is one node wide — every node lands at the same x.
    expect(layout.positions.get('a')?.x).toBe(layout.positions.get('b')?.x);
  });

  it('centers a wider level relative to a narrower one', () => {
    const layout = computeLayout(
      config({
        nodes: [
          { id: 'root', label: 'root' },
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        edges: [
          { id: 'e1', from: 'root', to: 'a' },
          { id: 'e2', from: 'root', to: 'b' },
        ],
      }),
    );
    const rootX = layout.positions.get('root')!.x;
    const aX = layout.positions.get('a')!.x;
    const bX = layout.positions.get('b')!.x;
    // The 2-wide level spans from aX to bX+NODE_WIDTH; root must be centered in it.
    const levelCenter = (aX + bX + NODE_WIDTH) / 2;
    expect(rootX + NODE_WIDTH / 2).toBeCloseTo(levelCenter, 1);
    expect(layout.width).toBe(2 * NODE_WIDTH + GAP_X);
  });

  it('falls back to the first node as an implicit root when every node has an incoming edge (a cycle)', () => {
    const layout = computeLayout(
      config({
        nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
        edges: [
          { id: 'e1', from: 'a', to: 'b' },
          { id: 'e2', from: 'b', to: 'a' },
        ],
      }),
    );
    // Every node still gets a position — nothing is silently dropped.
    expect(layout.positions.size).toBe(2);
  });

  it('places a node in a trailing level rather than dropping it when it is unreachable from any root', () => {
    // 'x' and 'y' form a 2-cycle with no edge from the main a->b chain, so
    // neither is a root (both have an incoming edge) and neither is ever
    // visited starting from the real root 'a' — this is what the trailing
    // "remaining" level exists to catch.
    const layout = computeLayout(
      config({
        nodes: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
          { id: 'x', label: 'X' },
          { id: 'y', label: 'Y' },
        ],
        edges: [
          { id: 'e1', from: 'a', to: 'b' },
          { id: 'e2', from: 'x', to: 'y' },
          { id: 'e3', from: 'y', to: 'x' },
        ],
      }),
    );
    expect(layout.positions.size).toBe(4);
    expect(layout.positions.get('x')?.level).toBe(2);
    expect(layout.positions.get('y')?.level).toBe(2);
  });
});
