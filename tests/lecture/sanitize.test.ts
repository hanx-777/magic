import { describe, expect, it } from 'vitest';
import { sanitizeLectureDeck } from '@/lib/lecture/sanitize';
import type { LectureScene } from '@/lib/lecture/types';
import type { LectureDeck } from '@/lib/kp/types';

function textScene(content: string): LectureScene {
  return {
    id: 's1',
    stageId: 'kp1',
    title: '第一页',
    order: 0,
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        id: 's1-canvas',
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: { backgroundColor: '#fff', themeColors: [], fontColor: '#000', fontName: 'Arial' },
        background: { type: 'solid', color: '#fff' },
        elements: [
          {
            id: 'el1',
            type: 'text',
            left: 0,
            top: 0,
            width: 100,
            height: 20,
            rotate: 0,
            content,
            defaultFontName: 'Arial',
            defaultColor: '#000',
          },
        ],
      },
    },
    actions: [{ id: 's1-a0', type: 'speech', text: content }],
  };
}

function shapeScene(shapeText: string): LectureScene {
  return {
    id: 's2',
    stageId: 'kp1',
    title: '第二页',
    order: 1,
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        id: 's2-canvas',
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: { backgroundColor: '#fff', themeColors: [], fontColor: '#000', fontName: 'Arial' },
        background: { type: 'solid', color: '#fff' },
        elements: [
          {
            id: 'el2',
            type: 'shape',
            left: 0,
            top: 0,
            width: 100,
            height: 20,
            rotate: 0,
            viewBox: [1000, 1000],
            path: 'M 0 0 L 1 1',
            fill: '#fff',
            fixedRatio: false,
            text: { content: shapeText, defaultFontName: 'Arial', defaultColor: '#000', align: 'middle' },
          },
        ],
      },
    },
    actions: [],
  };
}

/**
 * Regression coverage for the P2 write path this function exists to close:
 * SlideTextEditor lets a teacher's browser round-trip arbitrary HTML back
 * into studentLecture/teacherLecture, and assemble.ts's own sanitization
 * only ever sees content IT generates — a hand-edited draft never goes
 * through assemble.ts. Same stored-XSS risk tests/lecture/action-engine.test.ts
 * pins for wb_draw_text, at the publish/update boundary instead.
 */
describe('sanitizeLectureDeck', () => {
  it('strips a script tag from a slide text element', () => {
    const deck: LectureDeck = { scenes: [textScene('<p>ok</p><script>alert(1)</script>')] };
    const clean = sanitizeLectureDeck(deck);
    const el = clean.scenes[0];
    if (el.type !== 'slide') throw new Error('expected slide scene');
    const textEl = el.content.canvas.elements[0];
    if (textEl.type !== 'text') throw new Error('expected text element');
    expect(textEl.content).not.toContain('<script>');
    expect(textEl.content).toContain('<p>ok</p>');
  });

  it('strips an onerror attribute from a shape label', () => {
    const deck: LectureDeck = { scenes: [shapeScene('<img src=x onerror=alert(1)>')] };
    const clean = sanitizeLectureDeck(deck);
    const el = clean.scenes[0];
    if (el.type !== 'slide') throw new Error('expected slide scene');
    const shapeEl = el.content.canvas.elements[0];
    if (shapeEl.type !== 'shape') throw new Error('expected shape element');
    expect(shapeEl.text?.content).not.toContain('onerror');
    expect(shapeEl.text?.content).not.toContain('<img');
  });

  it('leaves speech action text untouched, including a literal "<"', () => {
    // LecturePlayer renders captions as plain JSX text, never
    // dangerouslySetInnerHTML — re-sanitizing here would mangle a "<" the
    // teacher typed on purpose (e.g. "n < 10") for no security benefit.
    const deck: LectureDeck = { scenes: [textScene('n < 10')] };
    const clean = sanitizeLectureDeck(deck);
    const action = clean.scenes[0].actions?.[0];
    expect(action?.type === 'speech' ? action.text : null).toBe('n < 10');
  });

  it('passes through an interactive scene unchanged', () => {
    const scene: LectureScene = {
      id: 'i1',
      stageId: 'kp1',
      title: '互动页',
      order: 0,
      type: 'interactive',
      content: { type: 'interactive', html: '<div>widget</div>', widgetType: 'diagram' },
      actions: [],
    };
    const clean = sanitizeLectureDeck({ scenes: [scene] });
    expect(clean.scenes[0]).toBe(scene);
  });
});
