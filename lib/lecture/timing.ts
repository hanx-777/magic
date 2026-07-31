/**
 * Timing spec for lecture playback — durations for fire-and-forget effects,
 * whiteboard actions, widget interactions, and the no-audio narration
 * estimate. Pulled verbatim from OpenMAIC's `lib/choreography/timing.ts`
 * (pristine copy at /Users/lxw/Documents/STEMotion/OpenMAIC); that file
 * documents these numbers as "behavior-defining" and host-agnostic (no
 * React/DOM dependency), which is exactly what a scoped lecture engine needs.
 */

// ==================== Effect / scene timing ====================

/** Duration (ms) a fire-and-forget effect (spotlight/laser) stays before auto-clearing. */
export const EFFECT_AUTO_CLEAR_MS = 5000;

/** Safety cap (ms) on how long playback waits for a video to finish. */
export const MAX_VIDEO_WAIT_MS = 5 * 60 * 1000;

// ==================== Whiteboard / widget action durations ====================

/** wb_open — open animation (slow spring). */
export const WB_OPEN_MS = 2000;

/** wb_draw_* (text/shape/chart/latex/table/line) — element fade-in. */
export const WB_DRAW_MS = 800;

/** wb_edit_code — line-level edit animation. */
export const WB_EDIT_MS = 600;

/** wb_delete — element removal. */
export const WB_DELETE_MS = 300;

/** wb_close — close animation (ease-out tween). */
export const WB_CLOSE_MS = 700;

/** widget_* interactions (highlight/setState/annotation/reveal). */
export const WIDGET_MS = 300;

/** wb_draw_code — typing animation: base 800ms + 50ms/line, capped at 3000ms. */
export function wbDrawCodeMs(lineCount: number): number {
  return Math.min(800 + lineCount * 50, 3000);
}

/** wb_clear — clear animation: base 380ms + 55ms/element, capped at 1400ms. */
export function wbClearMs(elementCount: number): number {
  return Math.min(380 + elementCount * 55, 1400);
}

// ==================== No-audio narration estimate ====================

/** Characters counted as CJK for the reading-timer heuristic. */
const CJK_REGEX = /[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g;

/** Text is treated as CJK when this fraction of its characters are CJK. */
const CJK_RATIO_THRESHOLD = 0.3;

/** Minimum estimated reading time (ms), regardless of length. */
const MIN_READING_MS = 2000;

/** CJK narration pace: ms per character (one char ≈ one word). */
const CJK_MS_PER_CHAR = 150;

/** Non-CJK narration pace: ms per word (≈250 WPM). */
const NON_CJK_MS_PER_WORD = 240;

export interface SpeechEstimateOptions {
  /** Playback speed multiplier; the estimate is divided by it. Default 1. */
  speed?: number;
}

/**
 * Estimate how long narration takes to "read" when there is no audio (this
 * project never generates TTS audio — every `speech` action renders as an
 * on-screen caption card, and this is what paces its auto-advance).
 */
export function estimateSpeechDurationMs(text: string, opts?: SpeechEstimateOptions): number {
  const speed = opts?.speed ?? 1;
  const cjkCount = (text.match(CJK_REGEX) || []).length;
  const isCJK = cjkCount > text.length * CJK_RATIO_THRESHOLD;
  const rawMs = isCJK
    ? Math.max(MIN_READING_MS, text.length * CJK_MS_PER_CHAR)
    : Math.max(MIN_READING_MS, text.split(/\s+/).filter(Boolean).length * NON_CJK_MS_PER_WORD);
  return rawMs / speed;
}
