"use client";

import type { PublicCodeInsight } from "@/lib/personalization/types";

/**
 * Buffered progress reporting.
 *
 * A student's work is the one thing in this product that cannot be
 * regenerated, so a flaky classroom network must not be able to destroy it.
 * Every record is written to localStorage first and only removed once the
 * server has acknowledged it; a failed POST leaves it queued and retried.
 *
 * Each record carries a client-generated `clientId` that the queue keys on,
 * so a retry of a request that actually succeeded (response lost on the way
 * back) cannot enqueue a second copy locally. Server-side de-duplication is
 * not attempted: a genuinely duplicated attempt row is harmless — the
 * dashboard reads the latest attempt and the best score — whereas dropping a
 * record is not.
 */

export type ProgressRecord =
  | { kind: "lecture"; kpId: string; sessionId?: string; completed?: boolean }
  | {
      kind: "concept";
      kpId: string;
      answers: Array<{
        questionId: string;
        selected: string[];
        isCorrect: boolean;
      }>;
    }
  | {
      kind: "code";
      kpId: string;
      code: string;
      verdict: string;
      passedCases: number;
      totalCases: number;
      totalMs?: number;
      hintLevel?: number;
      report?: unknown;
    }
  | { kind: "hint"; kpId: string; level: number; sourceId?: string };

interface Queued {
  clientId: string;
  record: ProgressRecord;
  queuedAt: number;
}

export interface ProgressAck {
  recorded?: boolean;
  submissionId?: string;
  insight?: PublicCodeInsight;
}

const QUEUE_KEY = "magic.progress.queue";
const listeners = new Set<(pending: number) => void>();

function readQueue(): Queued[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as Queued[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(q: Queued[]): void {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  } catch {
    /* quota or private mode — the in-flight POST is still attempted */
  }
  listeners.forEach((l) => l(q.length));
}

export function pendingCount(): number {
  return readQueue().length;
}

/** Subscribe to the unsynced count, for the "未同步" badge. */
export function subscribePending(fn: (pending: number) => void): () => void {
  listeners.add(fn);
  fn(pendingCount());
  return () => listeners.delete(fn);
}

/**
 * `clientId` is sent with the record so the server can recognise a retry of
 * something it already stored. Previously it was generated and kept only
 * locally, so a response lost in transit produced a duplicate row and an
 * inflated attempt count for the teacher.
 */
async function post(
  record: ProgressRecord,
  clientId: string,
): Promise<{ acknowledged: boolean; data: ProgressAck | null }> {
  try {
    const res = await fetch("/api/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...record, clientId }),
    });
    // 4xx other than 401 is terminal — the server will never accept this
    // record (malformed, or the student was disabled), so keeping it queued
    // would mean a permanent false "unsynced" badge and an endless retry.
    // 401 stays queued: the session may simply need renewing.
    if (res.status >= 400 && res.status < 500 && res.status !== 401)
      return { acknowledged: true, data: null };
    if (!res.ok) return { acknowledged: false, data: null };
    try {
      const body = (await res.json()) as { success?: boolean } & ProgressAck;
      return { acknowledged: body.success === false ? false : true, data: body };
    } catch {
      return { acknowledged: true, data: null };
    }
  } catch {
    return { acknowledged: false, data: null };
  }
}

/** Record something the student did. Never throws, never blocks the UI. */
export async function reportProgress(record: ProgressRecord): Promise<ProgressAck | null> {
  const entry: Queued = {
    clientId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    record,
    queuedAt: Date.now(),
  };
  writeQueue([...readQueue(), entry]);

  const response = await post(record, entry.clientId);
  if (response.acknowledged) {
    writeQueue(readQueue().filter((q) => q.clientId !== entry.clientId));
  }
  return response.data;
}

/** Drain whatever is queued. Safe to call repeatedly. */
export async function flushProgressQueue(): Promise<void> {
  const queue = readQueue();
  if (queue.length === 0) return;

  const remaining: Queued[] = [];
  for (const entry of queue) {
    if (!(await post(entry.record, entry.clientId)).acknowledged) {
      // Stop on the first failure: the rest will fail the same way, and
      // hammering a down server from every open tab helps nobody.
      remaining.push(entry, ...queue.slice(queue.indexOf(entry) + 1));
      break;
    }
  }
  writeQueue(remaining);
}

let started = false;

/** Retry on an interval and whenever the browser says the network is back. */
export function startProgressSync(): () => void {
  if (typeof window === "undefined" || started) return () => {};
  started = true;

  const timer = window.setInterval(() => void flushProgressQueue(), 15_000);
  const onOnline = () => void flushProgressQueue();
  window.addEventListener("online", onOnline);
  void flushProgressQueue();

  return () => {
    window.clearInterval(timer);
    window.removeEventListener("online", onOnline);
    started = false;
  };
}
