import { describe, expect, it } from 'vitest';
import { slideActionSchema } from '@/lib/lecture/generation/schema';
import { assembleSlideScene } from '@/lib/lecture/generation/assemble';
import type { SimpleSlideScene } from '@/lib/lecture/generation/schema';

/**
 * P4: widened the slide action vocabulary generation actually produces from
 * 7 to 10 kinds — wb_draw_line/wb_clear/wb_delete join the existing
 * wb_draw_text/wb_draw_shape family (DELIVERY.md known gap 5). These pin
 * that the new schema entries validate a realistic model response and that
 * assemble.ts expands them into the exact @openmaic/dsl Action shape
 * action-engine.ts already knows how to execute (it already supported all
 * three — this pass is only about the generation side catching up).
 */

function baseElement() {
  return { kind: 'text' as const, id: 'el1', left: 0, top: 0, width: 100, height: 20, html: '<p>x</p>' };
}

describe('widened slide action schema', () => {
  it('accepts a wb_draw_line action with an addressable elementId', () => {
    const result = slideActionSchema.safeParse({
      type: 'wb_draw_line',
      elementId: 'line-1',
      startX: 10,
      startY: 20,
      endX: 100,
      endY: 200,
      points: ['', 'arrow'],
    });
    expect(result.success).toBe(true);
  });

  it('rejects a wb_draw_line action missing elementId', () => {
    // Required here (unlike @openmaic/dsl's own optional field) so a later
    // wb_delete in the same script always has something to reference.
    const result = slideActionSchema.safeParse({
      type: 'wb_draw_line',
      startX: 0,
      startY: 0,
      endX: 10,
      endY: 10,
    });
    expect(result.success).toBe(false);
  });

  it('accepts wb_clear with no extra fields', () => {
    expect(slideActionSchema.safeParse({ type: 'wb_clear' }).success).toBe(true);
  });

  it('accepts wb_delete referencing a prior elementId', () => {
    expect(slideActionSchema.safeParse({ type: 'wb_delete', elementId: 'line-1' }).success).toBe(true);
  });

  it('rejects wb_delete missing elementId', () => {
    expect(slideActionSchema.safeParse({ type: 'wb_delete' }).success).toBe(false);
  });
});

describe('assembleSlideScene expansion of the new action kinds', () => {
  it('expands a draw-line-then-delete script into matching real Actions', () => {
    const scene: SimpleSlideScene = {
      id: 'scene1',
      title: '第一页',
      type: 'slide',
      elements: [baseElement()],
      actions: [
        { type: 'speech', text: '画一条线' },
        { type: 'wb_open' },
        {
          type: 'wb_draw_line',
          elementId: 'line-1',
          startX: 0,
          startY: 0,
          endX: 500,
          endY: 281,
          color: '#ff0000',
          width: 3,
          style: 'dashed',
          points: ['', 'arrow'],
        },
        { type: 'speech', text: '现在删掉它' },
        { type: 'wb_delete', elementId: 'line-1' },
        { type: 'wb_clear' },
        { type: 'wb_close' },
      ],
    };

    const result = assembleSlideScene(scene, 0, 'stage1');

    expect(result.actions?.[2]).toMatchObject({
      type: 'wb_draw_line',
      elementId: 'line-1',
      startX: 0,
      startY: 0,
      endX: 500,
      endY: 281,
      color: '#ff0000',
      width: 3,
      style: 'dashed',
      points: ['', 'arrow'],
    });
    expect(result.actions?.[4]).toMatchObject({ type: 'wb_delete', elementId: 'line-1' });
    expect(result.actions?.[5]).toMatchObject({ type: 'wb_clear' });
    // Every action still gets a unique, scene-scoped id like the pre-existing kinds.
    expect(new Set(result.actions?.map((a) => a.id)).size).toBe(result.actions?.length);
  });
});
