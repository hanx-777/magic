'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { codeToHtml } from 'shiki';
import { useTheme } from '@/lib/hooks/use-theme';
import { cn } from '@/lib/utils';

export interface CodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  language?: string;
  id?: string;
  ariaLabel?: string;
  className?: string;
}

// Must be pixel-identical between the highlighted <pre> layer and the
// invisible <textarea> on top of it, or the two visually drift apart as
// soon as there's more than one line.
const SHARED_TEXT_CLASS = 'whitespace-pre-wrap break-words font-mono text-sm leading-6 p-3';

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * A syntax-highlighted code box: shiki only highlights, it doesn't provide
 * an editable widget, so this uses the common "transparent textarea
 * overlaid on a highlighted <pre>" technique instead of pulling in a full
 * editor dependency (CodeMirror/Monaco) for what are always short teaching
 * snippets. The textarea carries the real value/cursor/selection; the <pre>
 * underneath is purely decorative (`pointer-events-none`, `aria-hidden`) and
 * re-rendered from `value` on every change via shiki's singleton highlighter.
 */
export function CodeEditor({ value, onChange, language = 'python', id, ariaLabel, className }: CodeEditorProps) {
  const { resolvedTheme } = useTheme();
  const shikiTheme = resolvedTheme === 'dark' ? 'github-dark' : 'github-light';
  const [html, setHtml] = useState<string | null>(null);
  const preRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    codeToHtml(value, { lang: language, theme: shikiTheme }).then((rendered) => {
      if (cancelled) return;
      // Strip shiki's own inline background-color so our container's
      // background shows through and matches the textarea underneath.
      setHtml(rendered.replace(/background-color:[^;"]*;?/, ''));
    });
    return () => {
      cancelled = true;
    };
  }, [value, language, shikiTheme]);

  function syncScroll() {
    if (preRef.current && textareaRef.current) {
      preRef.current.scrollTop = textareaRef.current.scrollTop;
      preRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  }

  function handleTab(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const target = e.currentTarget;
    const { selectionStart, selectionEnd } = target;
    const next = value.slice(0, selectionStart) + '    ' + value.slice(selectionEnd);
    onChange(next);
    requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = selectionStart + 4;
    });
  }

  return (
    <div className={cn('relative min-h-64 overflow-hidden rounded-md border bg-background', className)}>
      <div
        ref={preRef}
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 overflow-auto',
          '[&>pre]:m-0 [&>pre]:bg-transparent! [&>pre]:p-0 [&>pre]:font-[inherit] [&>pre]:text-[inherit] [&>pre]:leading-[inherit]',
          SHARED_TEXT_CLASS,
        )}
        dangerouslySetInnerHTML={{ __html: html ?? `<pre><code>${escapeHtml(value)}</code></pre>` }}
      />
      <textarea
        ref={textareaRef}
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={syncScroll}
        onKeyDown={handleTab}
        spellCheck={false}
        aria-label={ariaLabel}
        className={cn(
          'relative block h-full min-h-64 w-full resize-none bg-transparent text-transparent caret-foreground outline-none',
          SHARED_TEXT_CLASS,
        )}
      />
    </div>
  );
}
