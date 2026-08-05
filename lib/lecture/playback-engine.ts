/**
 * LecturePlaybackEngine — a small state machine over a linear `Scene[]`
 * lecture deck: which scene is showing, which action within it has run, and
 * whether playback is advancing on its own or paused. Modeled on the shape
 * of OpenMAIC's original `lib/playback/engine.ts` (scene index / action index
 * / status). Speech actions may wait for a persisted TTS asset, while the
 * `discussion` live-chat escape hatch remains unsupported here.
 */

import { LectureActionEngine, type LectureActionHost, type WidgetMessageCallback } from './action-engine';
import type { LectureScene } from './types';

export type { LectureScene } from './types';

export type PlaybackStatus = 'paused' | 'playing' | 'finished';

export interface PlaybackSnapshot {
  sceneIndex: number;
  /** -1 = the scene's slide is showing but no action in it has executed yet. */
  actionIndex: number;
  status: PlaybackStatus;
}

export class LecturePlaybackEngine {
  private readonly scenes: LectureScene[];
  private readonly actionEngine: LectureActionEngine;
  private snapshot: PlaybackSnapshot;
  private readonly listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private advancing = false;

  constructor(scenes: LectureScene[], host: LectureActionHost) {
    this.scenes = scenes;
    this.actionEngine = new LectureActionEngine(host);
    this.snapshot = { sceneIndex: 0, actionIndex: -1, status: scenes.length ? 'paused' : 'finished' };
  }

  getSnapshot = (): PlaybackSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get currentScene(): LectureScene | undefined {
    return this.scenes[this.snapshot.sceneIndex];
  }

  dispose(): void {
    this.controller?.abort();
    this.actionEngine.dispose();
  }

  setWidgetMessageCallback(callback: WidgetMessageCallback | null): void {
    this.actionEngine.setWidgetMessageCallback(callback);
  }

  setSpeechCallback(callback: ((audioId: string, signal?: AbortSignal) => Promise<void>) | null): void {
    this.actionEngine.setSpeechCallback(callback);
  }

  /** Start (or resume) continuous auto-advance. */
  play(): void {
    if (this.snapshot.status === 'finished' || this.snapshot.status === 'playing') return;
    this.update({ status: 'playing' });
    void this.pump();
  }

  pause(): void {
    this.controller?.abort();
    if (this.snapshot.status === 'playing') this.update({ status: 'paused' });
  }

  /** Execute exactly one more step (action or scene transition), without entering continuous playback. */
  async stepForward(): Promise<void> {
    if (this.advancing || this.snapshot.status === 'playing') return;
    const advanced = await this.advanceOnce();
    if (!advanced) this.update({ status: 'finished' });
  }

  /** Back to the start of the current scene, or the previous scene if already there. */
  stepBackward(): void {
    this.controller?.abort();
    if (this.snapshot.actionIndex >= 0) {
      this.update({ actionIndex: -1, status: 'paused' });
    } else if (this.snapshot.sceneIndex > 0) {
      this.update({ sceneIndex: this.snapshot.sceneIndex - 1, actionIndex: -1, status: 'paused' });
    }
  }

  goToScene(index: number): void {
    this.controller?.abort();
    const clamped = Math.max(0, Math.min(index, this.scenes.length - 1));
    this.update({ sceneIndex: clamped, actionIndex: -1, status: 'paused' });
  }

  private update(patch: Partial<PlaybackSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private async pump(): Promise<void> {
    while (this.snapshot.status === 'playing') {
      const advanced = await this.advanceOnce();
      if (!advanced) {
        this.update({ status: 'finished' });
        return;
      }
    }
  }

  /** Run the next queued action, or move to the next scene. Returns false once the deck is exhausted. */
  private async advanceOnce(): Promise<boolean> {
    this.advancing = true;
    try {
      const scene = this.scenes[this.snapshot.sceneIndex];
      if (!scene) return false;
      const actions = scene.actions ?? [];
      const nextActionIndex = this.snapshot.actionIndex + 1;

      if (nextActionIndex >= actions.length) {
        const nextSceneIndex = this.snapshot.sceneIndex + 1;
        if (nextSceneIndex >= this.scenes.length) return false;
        this.update({ sceneIndex: nextSceneIndex, actionIndex: -1 });
        return true;
      }

      this.controller = new AbortController();
      this.update({ actionIndex: nextActionIndex });
      await this.actionEngine.execute(actions[nextActionIndex], { signal: this.controller.signal });
      return true;
    } finally {
      this.advancing = false;
    }
  }
}
