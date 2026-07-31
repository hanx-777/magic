'use client';

import { useMemo, useState, useSyncExternalStore, useCallback } from 'react';
import { SlideCanvas } from '@openmaic/renderer';
import type { PPTElement, Slide } from '@openmaic/dsl';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { LecturePlaybackEngine, type LectureScene } from '@/lib/lecture/playback-engine';
import type { LectureActionHost } from '@/lib/lecture/action-engine';

/**
 * Plays a lecture deck: a real PPT canvas (via @openmaic/renderer's
 * SlideCanvas) advanced by spotlight/laser/whiteboard "课堂动作" instead of a
 * static scroll. No TTS — narration renders as an on-screen caption card.
 */
export function LecturePlayer({ scenes, className }: { scenes: LectureScene[]; className?: string }) {
  const [spotlight, setSpotlight] = useState<{ elementId: string; dimOpacity: number } | null>(null);
  const [laser, setLaser] = useState<{ elementId: string; color: string } | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [whiteboardElements, setWhiteboardElements] = useState<PPTElement[]>([]);

  // useState setters have a stable identity across the component's lifetime,
  // so the host object built from them is safe to create once via useMemo —
  // no refs needed to "see the latest setter".
  const host = useMemo<LectureActionHost>(
    () => ({
      setSpotlight: (elementId, dimOpacity) =>
        setSpotlight(elementId ? { elementId, dimOpacity: dimOpacity ?? 0.5 } : null),
      setLaser: (elementId, color) => setLaser(elementId ? { elementId, color: color ?? '#ff0000' } : null),
      setCaption: (text) => setCaption(text),
      updateWhiteboardElements: (updater) => setWhiteboardElements(updater),
      setWhiteboardOpen: (open) => setWhiteboardOpen(open),
    }),
    [],
  );

  // Lazy useState initializer (not a ref) — runs exactly once, which is what
  // "create the engine only on mount" requires; reading a ref during render
  // is the pattern this deliberately avoids.
  const [engine] = useState(() => new LecturePlaybackEngine(scenes, host));

  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
  const currentScene = engine.currentScene;
  const slide = currentScene?.content.canvas;

  const whiteboardSlide: Slide | null = useMemo(() => {
    if (!whiteboardOpen || !slide) return null;
    return {
      id: `${slide.id}-whiteboard`,
      viewportSize: slide.viewportSize,
      viewportRatio: slide.viewportRatio,
      theme: slide.theme,
      elements: whiteboardElements,
      background: { type: 'solid', color: '#ffffff' },
    };
  }, [whiteboardOpen, slide, whiteboardElements]);

  const handleTogglePlay = useCallback(() => {
    if (snapshot.status === 'playing') engine.pause();
    else engine.play();
  }, [engine, snapshot.status]);

  if (!slide) {
    return (
      <div className={cn('rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground', className)}>
        暂无讲解幻灯片
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-card">
        <SlideCanvas
          slide={slide}
          effects={{ spotlight: spotlight ?? undefined, laser: laser ?? undefined }}
          chrome={false}
        />

        {whiteboardSlide && (
          <div className="absolute inset-[4%] overflow-hidden rounded-lg border border-border shadow-lg">
            <SlideCanvas slide={whiteboardSlide} chrome={false} />
          </div>
        )}

        {caption && (
          <div className="absolute inset-x-4 bottom-4 rounded-lg bg-background/90 px-4 py-2.5 text-sm leading-relaxed shadow-md backdrop-blur">
            {caption}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          第 {snapshot.sceneIndex + 1} / {scenes.length} 页
          {currentScene?.title ? ` · ${currentScene.title}` : ''}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="icon-sm"
            variant="outline"
            onClick={() => engine.stepBackward()}
            disabled={snapshot.sceneIndex === 0 && snapshot.actionIndex < 0}
            aria-label="上一步"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="icon-sm" onClick={handleTogglePlay} aria-label={snapshot.status === 'playing' ? '暂停' : '播放'}>
            {snapshot.status === 'playing' ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            onClick={() => void engine.stepForward()}
            disabled={snapshot.status === 'finished'}
            aria-label="下一步"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
