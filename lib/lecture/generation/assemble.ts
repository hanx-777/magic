import type { Action, PPTElement, Slide, SlideTheme } from '@openmaic/dsl';
import type { LectureScene, InteractiveContent } from '@/lib/lecture/types';
import { sanitizeSlideHtml } from '../sanitize';
import type {
  SimpleElement,
  SimpleSlideAction,
  SimpleInteractiveAction,
  SimpleSlideScene,
  SimpleInteractiveScene,
} from './schema';

/**
 * Fixed app-level slide theme/viewport — the LLM never generates these. Kept
 * in lockstep with app/dev/lecture-demo/fixture.ts's hand-written fixture so
 * generated and hand-authored decks look identical.
 */
export const LECTURE_THEME: SlideTheme = {
  backgroundColor: '#fdfaf5',
  themeColors: ['#c96a43', '#8a5a44'],
  fontColor: '#3a3229',
  fontName: 'Microsoft YaHei',
};
export const LECTURE_VIEWPORT_SIZE = 1000;
export const LECTURE_VIEWPORT_RATIO = 0.5625;

const SHAPE_PATHS: Record<'rectangle' | 'circle' | 'triangle', string> = {
  rectangle: 'M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z',
  circle: 'M 500 0 A 500 500 0 1 1 499 0 Z',
  triangle: 'M 500 0 L 1000 1000 L 0 1000 Z',
};

function expandElement(el: SimpleElement): PPTElement {
  if (el.kind === 'text') {
    return {
      id: el.id,
      type: 'text',
      left: el.left,
      top: el.top,
      width: el.width,
      height: el.height,
      rotate: 0,
      content: sanitizeSlideHtml(el.html),
      defaultFontName: LECTURE_THEME.fontName,
      defaultColor: LECTURE_THEME.fontColor,
    };
  }
  return {
    id: el.id,
    type: 'shape',
    left: el.left,
    top: el.top,
    width: el.width,
    height: el.height,
    rotate: 0,
    viewBox: [1000, 1000],
    path: SHAPE_PATHS[el.shape],
    fill: el.fill,
    fixedRatio: false,
    text: el.label
      ? {
          content: sanitizeSlideHtml(`<p style="color:#ffffff;">${el.label}</p>`),
          defaultFontName: LECTURE_THEME.fontName,
          defaultColor: '#ffffff',
          align: 'middle',
        }
      : undefined,
  };
}

function expandSlideAction(action: SimpleSlideAction, index: number, sceneId: string): Action {
  const id = `${sceneId}-a${index}`;
  switch (action.type) {
    case 'speech':
      return { id, type: 'speech', text: action.text };
    case 'spotlight':
      return { id, type: 'spotlight', elementId: action.target, dimOpacity: action.dimOpacity };
    case 'laser':
      return { id, type: 'laser', elementId: action.target, color: action.color };
    case 'wb_open':
      return { id, type: 'wb_open' };
    case 'wb_close':
      return { id, type: 'wb_close' };
    case 'wb_draw_text':
      return {
        id,
        type: 'wb_draw_text',
        content: action.content,
        x: action.x,
        y: action.y,
        width: action.width,
        fontSize: action.fontSize,
      };
    case 'wb_draw_shape':
      return {
        id,
        type: 'wb_draw_shape',
        shape: action.shape,
        x: action.x,
        y: action.y,
        width: action.width,
        height: action.height,
        fillColor: action.fillColor,
      };
    case 'wb_draw_line':
      return {
        id,
        type: 'wb_draw_line',
        elementId: action.elementId,
        startX: action.startX,
        startY: action.startY,
        endX: action.endX,
        endY: action.endY,
        color: action.color,
        width: action.width,
        style: action.style,
        points: action.points,
      };
    case 'wb_clear':
      return { id, type: 'wb_clear' };
    case 'wb_delete':
      return { id, type: 'wb_delete', elementId: action.elementId };
  }
}

function expandInteractiveAction(action: SimpleInteractiveAction, index: number, sceneId: string): Action {
  const id = `${sceneId}-a${index}`;
  switch (action.type) {
    case 'speech':
      return { id, type: 'speech', text: action.text };
    case 'widget_highlight':
      return { id, type: 'widget_highlight', target: action.target, content: action.content };
    case 'widget_setState':
      return { id, type: 'widget_setState', state: action.state, content: action.content };
    case 'widget_annotation':
      return { id, type: 'widget_annotation', target: action.target, content: action.content };
    case 'widget_reveal':
      return { id, type: 'widget_reveal', target: action.target, content: action.content };
  }
}

function buildCanvas(slideId: string, elements: SimpleElement[]): Slide {
  return {
    id: slideId,
    viewportSize: LECTURE_VIEWPORT_SIZE,
    viewportRatio: LECTURE_VIEWPORT_RATIO,
    theme: LECTURE_THEME,
    background: { type: 'solid', color: LECTURE_THEME.backgroundColor },
    elements: elements.map(expandElement),
  };
}

/** Expand one LLM-produced 'slide' scene into a real LectureScene. */
export function assembleSlideScene(scene: SimpleSlideScene, order: number, stageId: string): LectureScene {
  return {
    id: scene.id,
    stageId,
    title: scene.title,
    order,
    type: 'slide',
    content: { type: 'slide', canvas: buildCanvas(`${scene.id}-canvas`, scene.elements) },
    actions: scene.actions.map((a, i) => expandSlideAction(a, i, scene.id)),
  };
}

/**
 * Expand one LLM-produced 'interactive' scene into a real LectureScene.
 * `html` must already be generated (by the matching `<widgetType>-content`
 * template) and passed in — this function only assembles the Scene wrapper,
 * it does not call the LLM.
 */
export function assembleInteractiveScene(
  scene: SimpleInteractiveScene,
  html: string,
  order: number,
  stageId: string,
): LectureScene {
  const content: InteractiveContent = {
    type: 'interactive',
    html,
    widgetType: scene.widgetType,
    widgetConfig: undefined,
  };
  return {
    id: scene.id,
    stageId,
    title: scene.title,
    order,
    type: 'interactive',
    content,
    actions: scene.actions.map((a, i) => expandInteractiveAction(a, i, scene.id)),
  };
}
