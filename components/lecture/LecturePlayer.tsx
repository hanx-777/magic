"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useCallback,
} from "react";
import { SlideCanvas } from "@openmaic/renderer";
import type { PPTElement, Slide } from "@openmaic/dsl";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LecturePlaybackEngine } from "@/lib/lecture/playback-engine";
import type { LectureActionHost } from "@/lib/lecture/action-engine";
import type { LectureScene, InteractiveContent } from "@/lib/lecture/types";
import { patchHtmlForIframe } from "@/lib/lecture/patch-html";

/**
 * Plays a lecture deck: a real PPT canvas (via @openmaic/renderer's
 * SlideCanvas) advanced by spotlight/laser/whiteboard "课堂动作" instead of a
 * static scroll. Speech actions use server-generated audio when available and
 * always retain the on-screen caption fallback. An 'interactive' scene
 * renders as one sandboxed Ultra Interaction widget instead of a slide.
 */
export interface LecturePlayerProps {
  scenes: LectureScene[];
  className?: string;
  onCompleted?: () => void;
  /**
   * Whether this player is the one currently on screen. Defaults to `true`
   * so existing callers are unaffected. Pass `false` when a host (e.g.
   * ModuleSwitcher) keeps this component mounted-but-hidden after switching
   * away from it — the playback engine's auto-advance loop has no idea it's
   * invisible and would otherwise keep stepping forward in the background,
   * so a student who left mid-playback would return to find the lecture
   * several slides further along than where they left it.
   */
  active?: boolean;
}

export function LecturePlayer({
  scenes,
  className,
  active = true,
  onCompleted,
}: LecturePlayerProps) {
  const [spotlight, setSpotlight] = useState<{
    elementId: string;
    dimOpacity: number;
  } | null>(null);
  const [laser, setLaser] = useState<{
    elementId: string;
    color: string;
  } | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [audioState, setAudioState] = useState<'idle' | 'loading' | 'playing' | 'unavailable'>('idle');
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [whiteboardElements, setWhiteboardElements] = useState<PPTElement[]>(
    [],
  );

  // Read lazily inside the widget-message callback (not during render) —
  // the standard "DOM ref used from an event handler" pattern, not the
  // ref-mirrors-state anti-pattern this file avoids elsewhere.
  const widgetIframeRef = useRef<HTMLIFrameElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlCache = useRef(new Map<string, string>());

  const playSpeech = useCallback(async (audioId: string, signal?: AbortSignal): Promise<void> => {
    setAudioState('loading');
    let objectUrl = audioUrlCache.current.get(audioId);
    if (!objectUrl) {
      const response = await fetch(`/api/lecture/audio/${encodeURIComponent(audioId)}`, {
        signal,
        credentials: 'same-origin',
      });
      if (!response.ok) {
        setAudioState('unavailable');
        throw new Error(`Lecture audio request failed: ${response.status}`);
      }
      objectUrl = URL.createObjectURL(await response.blob());
      audioUrlCache.current.set(audioId, objectUrl);
    }

    audioRef.current?.pause();
    const audio = new Audio(objectUrl);
    audioRef.current = audio;
    setAudioState('playing');
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (error?: Error) => {
        if (settled) return;
        settled = true;
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
        if (audioRef.current === audio) audioRef.current = null;
        setAudioState(error ? 'unavailable' : 'idle');
        if (error) reject(error);
        else resolve();
      };
      const onEnded = () => settle();
      const onError = () => settle(new Error('Lecture audio playback failed'));
      const onAbort = () => {
        audio.pause();
        settle();
      };
      audio.addEventListener('ended', onEnded);
      audio.addEventListener('error', onError);
      signal?.addEventListener('abort', onAbort, { once: true });
      void audio.play().catch((error: unknown) =>
        settle(error instanceof Error ? error : new Error('Lecture audio playback failed')),
      );
    });
  }, []);

  // useState setters have a stable identity across the component's lifetime,
  // so the host object built from them is safe to create once via useMemo —
  // no refs needed to "see the latest setter".
  const host = useMemo<LectureActionHost>(
    () => ({
      setSpotlight: (elementId, dimOpacity) =>
        setSpotlight(
          elementId ? { elementId, dimOpacity: dimOpacity ?? 0.5 } : null,
        ),
      setLaser: (elementId, color) =>
        setLaser(elementId ? { elementId, color: color ?? "#ff0000" } : null),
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

  // Wired post-mount, in an effect — not threaded through `host` at
  // construction, since a ref-closing callback reachable from the render-phase
  // useState initializer trips react-hooks/refs even though the ref is only
  // ever dereferenced later, from inside a widget action handler.
  useEffect(() => {
    engine.setWidgetMessageCallback((type, payload) => {
      widgetIframeRef.current?.contentWindow?.postMessage(
        { type, ...payload },
        "*",
      );
    });
    engine.setSpeechCallback(playSpeech);
    return () => {
      engine.setWidgetMessageCallback(null);
      engine.setSpeechCallback(null);
    };
  }, [engine, playSpeech]);

  useEffect(() => {
    if (!active) engine.pause();
  }, [active, engine]);

  useEffect(() => {
    const urls = audioUrlCache.current;
    return () => {
      audioRef.current?.pause();
      audioRef.current = null;
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    engine.getSnapshot,
  );
  const currentScene = engine.currentScene;
  const slide =
    currentScene?.type === "slide" ? currentScene.content.canvas : null;
  const interactiveContent =
    currentScene?.type === "interactive"
      ? (currentScene.content as InteractiveContent)
      : null;

  const completedRef = useRef(false);
  useEffect(() => {
    if (snapshot.status !== "finished" || completedRef.current) return;
    completedRef.current = true;
    onCompleted?.();
  }, [onCompleted, snapshot.status]);

  const whiteboardSlide: Slide | null = useMemo(() => {
    if (!whiteboardOpen || !slide) return null;
    return {
      id: `${slide.id}-whiteboard`,
      viewportSize: slide.viewportSize,
      viewportRatio: slide.viewportRatio,
      theme: slide.theme,
      elements: whiteboardElements,
      background: { type: "solid", color: "#ffffff" },
    };
  }, [whiteboardOpen, slide, whiteboardElements]);

  const handleTogglePlay = useCallback(() => {
    if (snapshot.status === "playing") engine.pause();
    else engine.play();
  }, [engine, snapshot.status]);

  if (!currentScene) {
    return (
      <div
        className={cn(
          "rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground",
          className,
        )}
      >
        暂无讲解幻灯片
      </div>
    );
  }

  return (
    <div
      className={cn("flex min-w-0 flex-col gap-3", className)}
      data-testid="lecture-player"
    >
      <div
        className="relative aspect-video min-w-0 w-full overflow-hidden rounded-xl border border-border bg-card"
        data-testid="lecture-slide"
      >
        {slide && (
          <SlideCanvas
            slide={slide}
            effects={{
              spotlight: spotlight ?? undefined,
              laser: laser ?? undefined,
            }}
            chrome={false}
          />
        )}

        {interactiveContent && (
          <iframe
            key={currentScene.id}
            ref={widgetIframeRef}
            srcDoc={patchHtmlForIframe(interactiveContent.html)}
            sandbox="allow-scripts allow-forms allow-popups"
            title={currentScene.title || "interactive-widget"}
            className="h-full w-full border-0"
          />
        )}

        {whiteboardSlide && (
          <div className="absolute inset-[4%] overflow-hidden rounded-lg border border-border shadow-lg">
            <SlideCanvas slide={whiteboardSlide} chrome={false} />
          </div>
        )}
      </div>

      {caption && (
        <div
          className="break-words rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm leading-relaxed text-foreground"
          data-testid="lecture-caption"
          aria-live="polite"
        >
          {caption}
        </div>
      )}

      <div
        className="flex items-center justify-between gap-2"
        data-testid="lecture-controls"
      >
        <div className="text-xs text-muted-foreground">
          讲解页 {snapshot.sceneIndex + 1}/{scenes.length}
          {currentScene?.title ? ` · ${currentScene.title}` : ""}
          {audioState === "loading" && " · 语音加载中"}
          {audioState === "unavailable" && " · 语音不可用，使用字幕"}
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
          <Button
            size="icon-sm"
            onClick={handleTogglePlay}
            aria-label={snapshot.status === "playing" ? "暂停" : "播放"}
          >
            {snapshot.status === "playing" ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4" />
            )}
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            onClick={() => void engine.stepForward()}
            disabled={snapshot.status === "finished"}
            aria-label="下一步"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
