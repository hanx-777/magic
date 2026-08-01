import { describe, expect, it, vi } from 'vitest';
import type { PPTElement } from '@openmaic/dsl';
import { LectureActionEngine, type LectureActionHost } from '@/lib/lecture/action-engine';

function makeHost(): LectureActionHost & { whiteboard: PPTElement[] } {
  const host = {
    whiteboard: [] as PPTElement[],
    setSpotlight: vi.fn(),
    setLaser: vi.fn(),
    setCaption: vi.fn(),
    setWhiteboardOpen: vi.fn(),
    updateWhiteboardElements: vi.fn((updater: (prev: PPTElement[]) => PPTElement[]) => {
      host.whiteboard = updater(host.whiteboard);
    }),
  };
  return host;
}

/**
 * Regression test for a real stored-XSS bug: `wb_draw_text`'s `content` is
 * LLM-generated (or hand-authored) text that ends up as a PPTTextElement's
 * `content`, rendered via @openmaic/renderer's BaseTextElement with
 * `dangerouslySetInnerHTML` on the student page's own origin — unlike Ultra
 * Interaction widget HTML, there is no sandboxed-iframe isolation here.
 * Slide text/shape elements were already sanitized at generation time
 * (lib/lecture/generation/assemble.ts), but this whiteboard-drawing action
 * handler sanitized nothing, so a malicious `content` string would reach
 * the DOM verbatim.
 */
describe('LectureActionEngine wb_draw_text', () => {
  it('strips a script tag out of drawn whiteboard text', async () => {
    const host = makeHost();
    const engine = new LectureActionEngine(host);

    await engine.execute(
      {
        id: 'a1',
        type: 'wb_draw_text',
        content: '<img src=x onerror="alert(1)">safe text',
        x: 10,
        y: 10,
      },
      { silent: true },
    );

    expect(host.whiteboard).toHaveLength(1);
    const el = host.whiteboard[0];
    expect(el.type).toBe('text');
    if (el.type !== 'text') throw new Error('expected a text element');
    expect(el.content).not.toContain('onerror');
    expect(el.content).not.toContain('<img');
    expect(el.content).toContain('safe text');
  });

  it('still draws plain, non-malicious text normally', async () => {
    const host = makeHost();
    const engine = new LectureActionEngine(host);

    await engine.execute(
      { id: 'a1', type: 'wb_draw_text', content: 'in 栈负责 push，out 栈负责 pop', x: 10, y: 10, fontSize: 22 },
      { silent: true },
    );

    expect(host.whiteboard).toHaveLength(1);
    const el = host.whiteboard[0];
    if (el.type !== 'text') throw new Error('expected a text element');
    expect(el.content).toContain('in 栈负责 push，out 栈负责 pop');
  });

  it('drops the draw entirely if sanitizing leaves nothing behind', async () => {
    const host = makeHost();
    const engine = new LectureActionEngine(host);

    await engine.execute(
      { id: 'a1', type: 'wb_draw_text', content: '<script>alert(1)</script>', x: 10, y: 10 },
      { silent: true },
    );

    expect(host.whiteboard).toHaveLength(0);
  });
});
