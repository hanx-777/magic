/**
 * LectureActionEngine — executes @openmaic/dsl's `Action` union against a
 * single lecture's local state, driving the same spotlight/laser/whiteboard/
 * widget interaction vocabulary OpenMAIC's original `lib/action/engine.ts`
 * did.
 *
 * Two deliberate departures from the original:
 * - Scoped, not global: the original reached into app-wide Zustand stores
 *   (useCanvasStore, useWhiteboardHistoryStore, a stage-wide `stageAPI`) that
 *   assumed exactly one "current classroom" existed. This engine instead
 *   drives a `LectureActionHost` — plain callbacks a single `LecturePlayer`
 *   instance supplies from its own React state — so a student deck and a
 *   teacher deck can each have one without fighting over shared state.
 * - Audio is optional: `speech` actions use a persisted audio asset when one
 *   is available, but always retain the deterministic caption-duration
 *   fallback so a provider outage cannot block a lesson.
 */

import katex from 'katex';
import type {
  Action,
  SpotlightAction,
  LaserAction,
  SpeechAction,
  PlayVideoAction,
  WbDrawTextAction,
  WbDrawShapeAction,
  WbDrawChartAction,
  WbDrawLatexAction,
  WbDrawTableAction,
  WbDrawLineAction,
  WbDrawCodeAction,
  WbEditCodeAction,
  WbDeleteAction,
  PPTElement,
  PPTCodeElement,
  PPTElementOutline,
  CodeLine,
  TableCell,
  LineStyleType,
} from '@openmaic/dsl';
import {
  EFFECT_AUTO_CLEAR_MS,
  MAX_VIDEO_WAIT_MS,
  WB_OPEN_MS,
  WB_DRAW_MS,
  WB_EDIT_MS,
  WB_DELETE_MS,
  WB_CLOSE_MS,
  WIDGET_MS,
  wbDrawCodeMs,
  wbClearMs,
  estimateSpeechDurationMs,
} from './timing';
import { sanitizeSlideHtml } from './sanitize';

const SHAPE_PATHS: Record<string, string> = {
  rectangle: 'M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z',
  circle: 'M 500 0 A 500 500 0 1 1 499 0 Z',
  triangle: 'M 500 0 L 1000 1000 L 0 1000 Z',
};

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

const LINE_STYLES: readonly LineStyleType[] = ['solid', 'dashed', 'dotted'];

/** WbDrawTableAction's `outline.style` is a loose `string` (dsl action.ts doesn't import the slide-element line-style type); narrow it here. */
function normalizeTableOutline(outline?: { width: number; style: string; color: string }): PPTElementOutline {
  if (!outline) return { width: 2, style: 'solid', color: '#eeece1' };
  const style = LINE_STYLES.includes(outline.style as LineStyleType) ? (outline.style as LineStyleType) : 'solid';
  return { width: outline.width, style, color: outline.color };
}

function codeToLines(code: string): CodeLine[] {
  return code.split('\n').map((content, i) => ({ id: `L${i + 1}`, content }));
}

let lineIdCounter = 0;
function generateLineIds(count: number): string[] {
  return Array.from({ length: count }, () => `L_${++lineIdCounter}_${Date.now().toString(36)}`);
}

export interface LectureActionHost {
  setSpotlight(elementId: string | null, dimOpacity?: number): void;
  setLaser(elementId: string | null, color?: string): void;
  /** speech captions — always rendered, including while audio is loading */
  setCaption(text: string | null): void;
  /** Plays a persisted speech asset and resolves when it ends. */
  playSpeech?(audioId: string, signal?: AbortSignal): Promise<void>;
  /** React setState-style updater — lets the engine read-and-write without a separate synchronous getter. */
  updateWhiteboardElements(updater: (prev: PPTElement[]) => PPTElement[]): void;
  setWhiteboardOpen(open: boolean): void;
  /** Resolves when the named video element finishes playing. Optional — omit if the deck never embeds video. */
  playVideo?(elementId: string, signal?: AbortSignal): Promise<void>;
}

export type WidgetMessageCallback = (type: string, payload: Record<string, unknown>) => void;

export interface ActionExecutionOptions {
  /** Skip all blocking delays — used for scrubbing/seeking. */
  silent?: boolean;
  signal?: AbortSignal;
}

export class LectureActionEngine {
  private host: LectureActionHost;
  private speechCallback: ((audioId: string, signal?: AbortSignal) => Promise<void>) | null = null;
  private effectTimer: ReturnType<typeof setTimeout> | null = null;
  // Set post-construction via setWidgetMessageCallback (from a useEffect, once
  // the host component has mounted its iframe) rather than threaded through
  // `host` at construction time — the widget iframe is a DOM ref, and a
  // ref-closing callback reachable from the constructor call itself would trip
  // react-hooks/refs' "may read a ref value during render" check even though
  // the actual dereference only ever happens later, inside an action handler.
  private widgetMessageCallback: WidgetMessageCallback | null = null;

  constructor(host: LectureActionHost) {
    this.host = host;
  }

  setWidgetMessageCallback(callback: WidgetMessageCallback | null): void {
    this.widgetMessageCallback = callback;
  }

  setSpeechCallback(callback: ((audioId: string, signal?: AbortSignal) => Promise<void>) | null): void {
    this.speechCallback = callback;
  }

  dispose(): void {
    if (this.effectTimer) {
      clearTimeout(this.effectTimer);
      this.effectTimer = null;
    }
  }

  async execute(action: Action, options: ActionExecutionOptions = {}): Promise<void> {
    switch (action.type) {
      case 'spotlight':
        this.executeSpotlight(action);
        return;
      case 'laser':
        this.executeLaser(action);
        return;
      case 'speech':
        return this.executeSpeech(action, options);
      case 'play_video':
        return this.executePlayVideo(action, options);
      case 'wb_open':
        return this.executeWbOpen(options);
      case 'wb_draw_text':
        return this.executeWbDrawText(action, options);
      case 'wb_draw_shape':
        return this.executeWbDrawShape(action, options);
      case 'wb_draw_chart':
        return this.executeWbDrawChart(action, options);
      case 'wb_draw_latex':
        return this.executeWbDrawLatex(action, options);
      case 'wb_draw_table':
        return this.executeWbDrawTable(action, options);
      case 'wb_draw_line':
        return this.executeWbDrawLine(action, options);
      case 'wb_draw_code':
        return this.executeWbDrawCode(action, options);
      case 'wb_edit_code':
        return this.executeWbEditCode(action, options);
      case 'wb_clear':
        return this.executeWbClear(options);
      case 'wb_delete':
        return this.executeWbDelete(action, options);
      case 'wb_close':
        return this.executeWbClose(options);
      case 'discussion':
        // Single-narrator lecture player, no live multi-agent escape hatch.
        // The generation pipeline never emits this type; if one shows up in
        // hand-authored or legacy data, skip it rather than hang playback.
        console.warn('[LectureActionEngine] "discussion" action is not supported here, skipping');
        return;
      case 'widget_highlight':
        return this.executeWidgetMessage('HIGHLIGHT_ELEMENT', {
          target: action.target,
          content: action.content,
        });
      case 'widget_setState':
        return this.executeWidgetMessage('SET_WIDGET_STATE', {
          state: action.state,
          content: action.content,
        });
      case 'widget_annotation':
        return this.executeWidgetMessage('ANNOTATE_ELEMENT', {
          target: action.target,
          content: action.content,
        });
      case 'widget_reveal':
        return this.executeWidgetMessage('REVEAL_ELEMENT', {
          target: action.target,
          content: action.content,
        });
    }
  }

  // ==================== Fire-and-forget ====================

  private scheduleEffectClear(): void {
    if (this.effectTimer) clearTimeout(this.effectTimer);
    this.effectTimer = setTimeout(() => {
      this.host.setSpotlight(null);
      this.host.setLaser(null);
      this.effectTimer = null;
    }, EFFECT_AUTO_CLEAR_MS);
  }

  private executeSpotlight(action: SpotlightAction): void {
    this.host.setSpotlight(action.elementId, action.dimOpacity ?? 0.5);
    this.scheduleEffectClear();
  }

  private executeLaser(action: LaserAction): void {
    this.host.setLaser(action.elementId, action.color ?? '#ff0000');
    this.scheduleEffectClear();
  }

  // ==================== Speech ====================

  private async executeSpeech(action: SpeechAction, options: ActionExecutionOptions): Promise<void> {
    this.host.setCaption(action.text);
    if (options.silent) return;

    const playSpeech = this.speechCallback || this.host.playSpeech;
    if (action.audioId && playSpeech) {
      try {
        await playSpeech(action.audioId, options.signal);
        return;
      } catch (error) {
        if (options.signal?.aborted) return;
        console.warn('[LectureActionEngine] speech audio unavailable, using caption timing', error);
      }
    }
    await delay(estimateSpeechDurationMs(action.text, { speed: action.speed }), options.signal);
  }

  // ==================== Video ====================

  private async executePlayVideo(action: PlayVideoAction, options: ActionExecutionOptions): Promise<void> {
    if (!this.host.playVideo || options.silent) return;
    await Promise.race([
      this.host.playVideo(action.elementId, options.signal),
      delay(MAX_VIDEO_WAIT_MS, options.signal),
    ]);
  }

  // ==================== Whiteboard ====================

  private addWhiteboardElement(element: PPTElement): void {
    this.host.updateWhiteboardElements((prev) => [...prev.filter((el) => el.id !== element.id), element]);
  }

  private async draw(build: () => void, options: ActionExecutionOptions, ms: number): Promise<void> {
    build();
    if (options.silent) return;
    await delay(ms, options.signal);
  }

  private async executeWbOpen(options: ActionExecutionOptions): Promise<void> {
    this.host.setWhiteboardOpen(true);
    if (options.silent) return;
    await delay(WB_OPEN_MS, options.signal);
  }

  private async executeWbClose(options: ActionExecutionOptions): Promise<void> {
    this.host.setWhiteboardOpen(false);
    if (options.silent) return;
    await delay(WB_CLOSE_MS, options.signal);
  }

  private async executeWbDrawText(action: WbDrawTextAction, options: ActionExecutionOptions): Promise<void> {
    const fontSize = action.fontSize ?? 18;
    let htmlContent = action.content ?? '';
    if (!htmlContent) return;
    if (!htmlContent.startsWith('<')) {
      htmlContent = `<p style="font-size: ${fontSize}px;">${htmlContent}</p>`;
    }
    // action.content is untrusted (LLM-generated) the same way a slide
    // text/shape element's content is — sanitize it before it reaches
    // dangerouslySetInnerHTML. Unlike slide elements (sanitized once at
    // generation time in assemble.ts), a whiteboard action can also be
    // hand-authored or come from another future source, so this has to be
    // enforced here at the point of use, not just upstream.
    htmlContent = sanitizeSlideHtml(htmlContent);
    if (!htmlContent) return;
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-text-${Date.now()}`,
          type: 'text',
          content: htmlContent,
          left: action.x,
          top: action.y,
          width: action.width ?? 400,
          height: action.height ?? 100,
          rotate: 0,
          defaultFontName: 'Microsoft YaHei',
          defaultColor: action.color ?? '#333333',
        }),
      options,
      WB_DRAW_MS,
    );
  }

  private async executeWbDrawShape(action: WbDrawShapeAction, options: ActionExecutionOptions): Promise<void> {
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-shape-${Date.now()}`,
          type: 'shape',
          viewBox: [1000, 1000],
          path: SHAPE_PATHS[action.shape] ?? SHAPE_PATHS.rectangle,
          left: action.x,
          top: action.y,
          width: action.width,
          height: action.height,
          rotate: 0,
          fill: action.fillColor ?? '#5b9bd5',
          fixedRatio: false,
        }),
      options,
      WB_DRAW_MS,
    );
  }

  private async executeWbDrawChart(action: WbDrawChartAction, options: ActionExecutionOptions): Promise<void> {
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-chart-${Date.now()}`,
          type: 'chart',
          left: action.x,
          top: action.y,
          width: action.width,
          height: action.height,
          rotate: 0,
          chartType: action.chartType,
          data: action.data,
          themeColors: action.themeColors ?? ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000', '#4472c4'],
        }),
      options,
      WB_DRAW_MS,
    );
  }

  private async executeWbDrawLatex(action: WbDrawLatexAction, options: ActionExecutionOptions): Promise<void> {
    let html: string;
    try {
      html = katex.renderToString(action.latex, { throwOnError: false, displayMode: true, output: 'html' });
    } catch (err) {
      console.warn(`[LectureActionEngine] failed to render latex "${action.latex}":`, err);
      return;
    }
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-latex-${Date.now()}`,
          type: 'latex',
          left: action.x,
          top: action.y,
          width: action.width ?? 400,
          height: action.height ?? 80,
          rotate: 0,
          latex: action.latex,
          html,
          color: action.color ?? '#000000',
          fixedRatio: true,
        }),
      options,
      WB_DRAW_MS,
    );
  }

  private async executeWbDrawTable(action: WbDrawTableAction, options: ActionExecutionOptions): Promise<void> {
    const rows = action.data.length;
    const cols = rows > 0 ? action.data[0].length : 0;
    if (rows === 0 || cols === 0) return;
    const colWidths = Array(cols).fill(1 / cols);
    let cellId = 0;
    const data: TableCell[][] = action.data.map((row) =>
      row.map((text) => ({ id: `cell_${cellId++}`, colspan: 1, rowspan: 1, text })),
    );
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-table-${Date.now()}`,
          type: 'table',
          left: action.x,
          top: action.y,
          width: action.width,
          height: action.height,
          rotate: 0,
          colWidths,
          cellMinHeight: 36,
          data,
          outline: normalizeTableOutline(action.outline),
          theme: action.theme
            ? {
                color: action.theme.color,
                rowHeader: true,
                rowFooter: false,
                colHeader: false,
                colFooter: false,
              }
            : undefined,
        }),
      options,
      WB_DRAW_MS,
    );
  }

  private async executeWbDrawLine(action: WbDrawLineAction, options: ActionExecutionOptions): Promise<void> {
    const left = Math.min(action.startX, action.endX);
    const top = Math.min(action.startY, action.endY);
    const start: [number, number] = [action.startX - left, action.startY - top];
    const end: [number, number] = [action.endX - left, action.endY - top];
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-line-${Date.now()}`,
          type: 'line',
          left,
          top,
          width: action.width ?? 2,
          start,
          end,
          style: action.style ?? 'solid',
          color: action.color ?? '#333333',
          points: action.points ?? ['', ''],
        }),
      options,
      WB_DRAW_MS,
    );
  }

  private async executeWbDrawCode(action: WbDrawCodeAction, options: ActionExecutionOptions): Promise<void> {
    const lines = codeToLines(action.code);
    await this.draw(
      () =>
        this.addWhiteboardElement({
          id: action.elementId || `wb-code-${Date.now()}`,
          type: 'code',
          language: action.language,
          lines,
          fileName: action.fileName,
          showLineNumbers: true,
          fontSize: 14,
          left: action.x,
          top: action.y,
          width: action.width ?? 500,
          height: action.height ?? 300,
          rotate: 0,
        }),
      options,
      wbDrawCodeMs(lines.length),
    );
  }

  private async executeWbEditCode(action: WbEditCodeAction, options: ActionExecutionOptions): Promise<void> {
    await this.draw(
      () =>
        this.host.updateWhiteboardElements((prev) => {
          const target = prev.find((el) => el.id === action.elementId);
          if (!target || target.type !== 'code') return prev;
          const element = target as PPTCodeElement;

          let lines: CodeLine[] = [...element.lines];
          const newContentLines = action.content ? action.content.split('\n') : [];
          const newLineIds = generateLineIds(newContentLines.length);

          switch (action.operation) {
            case 'insert_after': {
              const idx = lines.findIndex((l) => l.id === action.lineId);
              if (idx === -1) return prev;
              lines.splice(idx + 1, 0, ...newContentLines.map((content, i) => ({ id: newLineIds[i], content })));
              break;
            }
            case 'insert_before': {
              const idx = lines.findIndex((l) => l.id === action.lineId);
              if (idx === -1) return prev;
              lines.splice(idx, 0, ...newContentLines.map((content, i) => ({ id: newLineIds[i], content })));
              break;
            }
            case 'delete_lines': {
              if (!action.lineIds?.length) return prev;
              const deleteSet = new Set(action.lineIds);
              lines = lines.filter((l) => !deleteSet.has(l.id));
              break;
            }
            case 'replace_lines': {
              if (!action.lineIds?.length) return prev;
              const replaceIds = action.lineIds;
              const firstIdx = lines.findIndex((l) => l.id === replaceIds[0]);
              if (firstIdx === -1) return prev;
              const deleteSet = new Set(replaceIds);
              lines = lines.filter((l) => !deleteSet.has(l.id));
              lines.splice(
                firstIdx,
                0,
                ...newContentLines.map((content, i) => ({
                  id: i < replaceIds.length ? replaceIds[i] : newLineIds[i],
                  content,
                })),
              );
              break;
            }
          }

          return prev.map((el) => (el.id === action.elementId ? { ...element, lines } : el));
        }),
      options,
      WB_EDIT_MS,
    );
  }

  private async executeWbDelete(action: WbDeleteAction, options: ActionExecutionOptions): Promise<void> {
    await this.draw(
      () => this.host.updateWhiteboardElements((prev) => prev.filter((el) => el.id !== action.elementId)),
      options,
      WB_DELETE_MS,
    );
  }

  private async executeWbClear(options: ActionExecutionOptions): Promise<void> {
    // React invokes a setState updater synchronously, so `count` is available
    // immediately after this call even though the re-render itself is deferred.
    let count = 0;
    this.host.updateWhiteboardElements((prev) => {
      count = prev.length;
      return [];
    });
    if (count === 0 || options.silent) return;
    await delay(wbClearMs(count), options.signal);
  }

  // ==================== Widget (postMessage) ====================

  private async executeWidgetMessage(type: string, payload: Record<string, unknown>): Promise<void> {
    if (this.widgetMessageCallback) {
      this.widgetMessageCallback(type, payload);
    } else {
      console.warn(`[LectureActionEngine] widget message callback not set, cannot send: ${type}`);
    }
    await delay(WIDGET_MS);
  }
}
