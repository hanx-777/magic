'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SiteBrand } from '@/components/site-brand';
import { GlobalControls } from '@/components/global-controls';
import { SyncBadge } from '@/components/sync-badge';
import { cn } from '@/lib/utils';

export interface ModuleDef {
  id: string;
  label: string;
  /** Render prop (not a plain node) so a module can react to becoming active/inactive — e.g. LecturePlayer pausing playback when switched away from. */
  content: (isActive: boolean) => React.ReactNode;
}

export interface ModuleSwitcherProps {
  modules: ModuleDef[];
  eyebrow?: string;
  title?: string;
  backHref?: string;
  /** True when hosted inside another page's own chrome (e.g. /teach's preview) — suppresses the back link and title row, keeping only the prev/next/expand controls, and fills its parent's height instead of the full viewport. */
  embedded?: boolean;
}

/**
 * Full-screen module pager: exactly one module is visible at a time,
 * switched via prev/next buttons (plus an expand-to-jump pill row), instead
 * of the old single continuously-scrolling page.
 *
 * A module keeps its mounted React subtree alive forever once first visited
 * (`mountedIndices`), toggling only `visibility` — never conditionally
 * unmounts. Two stateful children depend on this: LecturePlayer's playback
 * engine is created via a lazy useState initializer that only runs once per
 * mount (unmounting would reset it to slide 1), and PyodideRunner holds
 * typed code / run results in local state that would otherwise be lost on
 * every switch away. `visibility:hidden` (not `display:none`) is used
 * specifically so a layout-dependent child like SlideCanvas never sees its
 * container collapse to 0×0 while hidden. Not eagerly mounting all modules
 * up front matters too: PyodideRunner starts downloading ~10MB of Pyodide
 * wasm on mount, which should only happen once a student actually opens the
 * exercise module, not for every visitor on page load.
 */
export function ModuleSwitcher({ modules, eyebrow, title, backHref, embedded = false }: ModuleSwitcherProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [mountedIndices, setMountedIndices] = useState<Set<number>>(() => new Set([0]));
  const [expanded, setExpanded] = useState(false);

  const goTo = (index: number) => {
    const clamped = Math.max(0, Math.min(index, modules.length - 1));
    setMountedIndices((prev) => (prev.has(clamped) ? prev : new Set(prev).add(clamped)));
    setActiveIndex(clamped);
    setExpanded(false);
  };

  const active = modules[activeIndex];

  return (
    <div className={cn('flex w-full flex-col overflow-hidden', embedded ? 'h-full' : 'h-dvh')}>
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-background/95 px-4 py-3 backdrop-blur sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {/* Only the standalone student page gets the brand/home link —
                when embedded, the host page (TeachPreview) owns that chrome. */}
            {!embedded && <SiteBrand />}
            {backHref && (
              <Link
                href={backHref}
                className="shrink-0 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                ← 返回
              </Link>
            )}
            {(eyebrow || title) && (
              <div className="min-w-0">
                {eyebrow && <p className="truncate text-xs text-muted-foreground">{eyebrow}</p>}
                {title && <p className="truncate text-sm font-semibold">{title}</p>}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="icon-sm"
              variant="outline"
              onClick={() => goTo(activeIndex - 1)}
              disabled={activeIndex === 0}
              aria-label="上一模块"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="whitespace-nowrap px-1 text-xs text-muted-foreground">
              {activeIndex + 1} / {modules.length} · {active.label}
            </span>
            <Button
              size="icon-sm"
              variant="outline"
              onClick={() => goTo(activeIndex + 1)}
              disabled={activeIndex === modules.length - 1}
              aria-label="下一模块"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-label="展开全部模块"
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>
            {!embedded && (
              <>
                <SyncBadge />
                <span className="mx-1 h-4 w-px bg-border" aria-hidden />
                <GlobalControls compact />
              </>
            )}
          </div>
        </div>

        {expanded && (
          <div className="flex w-fit gap-1 rounded-lg bg-muted/60 p-1">
            {modules.map((m, i) => (
              <button
                key={m.id}
                type="button"
                onClick={() => goTo(i)}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                  i === activeIndex ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        {modules.map((m, i) =>
          mountedIndices.has(i) ? (
            <div
              key={m.id}
              inert={i !== activeIndex}
              className={cn(
                'absolute inset-0 flex flex-col',
                i === activeIndex ? 'visible pointer-events-auto' : 'invisible pointer-events-none',
              )}
            >
              {m.content(i === activeIndex)}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}
