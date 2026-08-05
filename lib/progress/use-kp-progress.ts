"use client";

import { useEffect, useState } from "react";
import { reportProgress, startProgressSync } from "./client";
import type { PublicCodeInsight } from "@/lib/personalization/types";

export interface RestoredState {
  /** null while still loading — callers must not mount editors before this resolves. */
  initialAnswers: Record<string, string[]> | null;
  initialCode: string | null;
  initialInsight: PublicCodeInsight | null;
  loaded: boolean;
  lectureSessionId: string;
}

function newLectureSessionId(kpId: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `lecture-${kpId}-${Date.now()}`;
}

/**
 * Loads the signed-in student's prior state for one knowledge point and
 * starts the retry pump for queued records.
 *
 * `loaded` matters: ConceptCheck and PyodideRunner seed their state from
 * props on first render only, so mounting them before the fetch resolves
 * would permanently show an empty form even though saved work exists. The
 * caller holds them back until this flips.
 */
export function useKpProgress(kpId: string, enabled: boolean): RestoredState {
  const [state, setState] = useState<RestoredState>({
    initialAnswers: null,
    initialCode: null,
    initialInsight: null,
    loaded: false,
    lectureSessionId: newLectureSessionId(kpId),
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const stop = startProgressSync();

    fetch(`/api/progress?kpId=${encodeURIComponent(kpId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        setState((previous) => ({
          ...previous,
          initialAnswers: d?.lastAttempt?.answers ?? null,
          initialCode: d?.lastCode ?? null,
          initialInsight: d?.lastInsight ?? null,
          loaded: true,
        }));
      })
      .catch(() => {
        // Offline or signed out: fall through to a blank slate rather than
        // blocking the page. Anything submitted now still queues locally.
        if (!cancelled) setState((s) => ({ ...s, loaded: true }));
      });

    // Reaching the page is itself the signal that the lecture was opened.
    void reportProgress({
      kind: "lecture",
      kpId,
      sessionId: state.lectureSessionId,
    });

    return () => {
      cancelled = true;
      stop();
    };
  }, [kpId, enabled, state.lectureSessionId]);

  // Derived rather than written from the effect: with tracking off there is
  // nothing to wait for, and the components downstream must not be held back
  // behind a `loaded` flag that would never flip.
  return enabled
    ? state
    : {
        initialAnswers: null,
        initialCode: null,
        initialInsight: null,
        loaded: true,
        lectureSessionId: newLectureSessionId(kpId),
      };
}
