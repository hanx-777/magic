import type { LectureScene } from '@/lib/lecture/playback-engine';

const THEME = {
  backgroundColor: '#fdfaf5',
  themeColors: ['#c96a43', '#8a5a44'],
  fontColor: '#3a3229',
  fontName: 'Microsoft YaHei',
};

const VIEWPORT_SIZE = 1000;
const VIEWPORT_RATIO = 0.5625;

/**
 * Hand-written verification fixture for Phase R1: two slides that exercise
 * spotlight, laser, and a whiteboard draw sequence — the three "课堂动作"
 * mechanisms the restoration is about. No LLM involved; this is a fixed
 * deck used purely to confirm LecturePlayer + LectureActionEngine actually
 * animate in the browser before any generation-pipeline work starts.
 */
export const fixtureScenes: LectureScene[] = [
  {
    id: 'scene-1',
    stageId: 'lecture-demo',
    title: '什么是队列',
    order: 0,
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        id: 'slide-1',
        viewportSize: VIEWPORT_SIZE,
        viewportRatio: VIEWPORT_RATIO,
        theme: THEME,
        background: { type: 'solid', color: '#fdfaf5' },
        elements: [
          {
            id: 'title-1',
            type: 'text',
            left: 60,
            top: 40,
            width: 880,
            height: 80,
            rotate: 0,
            content: '<p style="font-size: 44px; font-weight: 600;">队列（Queue）</p>',
            defaultFontName: 'Microsoft YaHei',
            defaultColor: '#3a3229',
          },
          {
            id: 'body-1',
            type: 'text',
            left: 60,
            top: 150,
            width: 880,
            height: 200,
            rotate: 0,
            content:
              '<p style="font-size: 24px;">先进先出（FIFO）的线性表：只能在队尾插入，在队头删除。</p>',
            defaultFontName: 'Microsoft YaHei',
            defaultColor: '#3a3229',
          },
          {
            id: 'shape-front',
            type: 'shape',
            left: 100,
            top: 380,
            width: 160,
            height: 100,
            rotate: 0,
            viewBox: [1000, 1000],
            path: 'M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z',
            fill: '#c96a43',
            fixedRatio: false,
            text: {
              content: '<p style="color:#fff;">队头</p>',
              defaultFontName: 'Microsoft YaHei',
              defaultColor: '#ffffff',
              align: 'middle',
            },
          },
          {
            id: 'shape-rear',
            type: 'shape',
            left: 740,
            top: 380,
            width: 160,
            height: 100,
            rotate: 0,
            viewBox: [1000, 1000],
            path: 'M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z',
            fill: '#8a5a44',
            fixedRatio: false,
            text: {
              content: '<p style="color:#fff;">队尾</p>',
              defaultFontName: 'Microsoft YaHei',
              defaultColor: '#ffffff',
              align: 'middle',
            },
          },
        ],
      },
    },
    actions: [
      { id: 'a1', type: 'speech', text: '这一页我们先认识队列这种数据结构，它遵循先进先出的原则。' },
      { id: 'a2', type: 'spotlight', elementId: 'title-1', dimOpacity: 0.6 },
      { id: 'a3', type: 'speech', text: '注意看，队头只能删除元素，队尾只能插入元素。' },
      { id: 'a4', type: 'laser', elementId: 'shape-front', color: '#c96a43' },
    ],
  },
  {
    id: 'scene-2',
    stageId: 'lecture-demo',
    title: '用两个栈实现队列',
    order: 1,
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        id: 'slide-2',
        viewportSize: VIEWPORT_SIZE,
        viewportRatio: VIEWPORT_RATIO,
        theme: THEME,
        background: { type: 'solid', color: '#fdfaf5' },
        elements: [
          {
            id: 'title-2',
            type: 'text',
            left: 60,
            top: 40,
            width: 880,
            height: 80,
            rotate: 0,
            content: '<p style="font-size: 40px; font-weight: 600;">思路：两个栈互相倒腾</p>',
            defaultFontName: 'Microsoft YaHei',
            defaultColor: '#3a3229',
          },
        ],
      },
    },
    actions: [
      { id: 'b1', type: 'speech', text: '我们打开一块白板，手动画一遍这个过程。' },
      { id: 'b2', type: 'wb_open' },
      {
        id: 'b3',
        type: 'wb_draw_text',
        content: 'in 栈负责 push，out 栈负责 pop',
        x: 80,
        y: 60,
        width: 500,
        fontSize: 22,
      },
      {
        id: 'b4',
        type: 'wb_draw_shape',
        shape: 'rectangle',
        x: 80,
        y: 160,
        width: 200,
        height: 260,
        fillColor: '#c96a43',
      },
      {
        id: 'b5',
        type: 'wb_draw_shape',
        shape: 'rectangle',
        x: 380,
        y: 160,
        width: 200,
        height: 260,
        fillColor: '#8a5a44',
      },
      { id: 'b6', type: 'speech', text: 'pop 时如果 out 栈是空的，就把 in 栈整体倒进 out 栈。' },
      { id: 'b7', type: 'wb_close' },
    ],
  },
  {
    id: 'scene-3',
    stageId: 'lecture-demo',
    title: 'Ultra Interaction 验证（simulation）',
    order: 2,
    type: 'interactive',
    content: {
      type: 'interactive',
      widgetType: 'simulation',
      html: `<!DOCTYPE html>
<html><head><meta charset="utf-8" /></head>
<body style="margin:0;display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif;background:#fdfaf5;">
  <div id="box" style="width:200px;height:120px;border:4px solid #8a5a44;border-radius:8px;display:flex;align-items:center;justify-content:center;transition:border-color 0.2s, transform 0.2s;">
    <span id="label">等待 widget_highlight…</span>
  </div>
  <script>
    window.addEventListener('message', function (e) {
      var d = e.data;
      if (!d || !d.type) return;
      if (d.type === 'HIGHLIGHT_ELEMENT') {
        var box = document.getElementById('box');
        var label = document.getElementById('label');
        box.style.borderColor = '#c96a43';
        box.style.transform = 'scale(1.05)';
        label.textContent = d.content || ('highlighted: ' + d.target);
      }
    });
  </script>
</body></html>`,
    },
    actions: [
      { id: 'c1', type: 'speech', text: '这是一个 Ultra Interaction 小组件，用来验证 widget_highlight 动作能通过 postMessage 触发。' },
      { id: 'c2', type: 'widget_highlight', target: '#box', content: '收到 widget_highlight！' },
    ],
  },
];
