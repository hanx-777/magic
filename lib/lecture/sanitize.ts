import sanitizeHtml from 'sanitize-html';
import type { LectureScene } from './types';
import type { LectureDeck } from '@/lib/kp/types';

/**
 * Any text that ends up as a PPTElement's `content` — a slide text element,
 * a shape label, or a whiteboard element drawn by a `wb_draw_text` action —
 * renders on the STUDENT page's own origin via `dangerouslySetInnerHTML`
 * (@openmaic/renderer's BaseTextElement). Unlike Ultra Interaction widget
 * HTML, which is confined to a sandboxed null-origin iframe, this has no
 * isolation of its own. A prompt-injected or simply malformed LLM response
 * could otherwise plant a stored XSS that runs in every student's session.
 * Sanitize to a tight allowlist before any of this content is ever
 * persisted (lib/lecture/generation/assemble.ts) or executed
 * (lib/lecture/action-engine.ts's wb_draw_text handler) — both call sites
 * matter: a hand-authored fixture or future action source can reach
 * executeWbDrawText without ever going through assemble.ts first.
 */
export function sanitizeSlideHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ['p', 'strong', 'em', 'b', 'i', 'u', 'br', 'span', 'code'],
    allowedAttributes: {
      '*': ['style'],
    },
    allowedStyles: {
      '*': {
        'font-size': [/^\d+(\.\d+)?px$/],
        'font-weight': [/^(normal|bold|[1-9]00)$/],
        color: [/^#[0-9a-fA-F]{3,8}$/],
      },
    },
    disallowedTagsMode: 'discard',
  });
}

/**
 * Re-sanitizes every text/shape element's `content` in a deck that has
 * passed through a client we do not fully trust — specifically the P2
 * slide-text editor (components/knowledge/SlideTextEditor.tsx), which lets a
 * teacher's browser round-trip arbitrary HTML back into `studentLecture`/
 * `teacherLecture` before /api/kp/publish persists it. `assemble.ts` only
 * sanitizes content it generates itself; it never sees a hand-edited draft.
 * Called at the publish/update boundary, not on every keystroke, so the
 * editor stays a plain textarea with no client-side HTML sanitizer bundled.
 * `speech` action `text` is deliberately left alone — LecturePlayer renders
 * captions as plain JSX text, never `dangerouslySetInnerHTML`, so it carries
 * no injection risk and re-sanitizing it would just mangle "<" the teacher
 * typed on purpose.
 */
export function sanitizeLectureDeck(deck: LectureDeck): LectureDeck {
  return {
    scenes: deck.scenes.map((scene): LectureScene => {
      if (scene.type !== 'slide') return scene;
      return {
        ...scene,
        content: {
          ...scene.content,
          canvas: {
            ...scene.content.canvas,
            elements: scene.content.canvas.elements.map((el) => {
              if (el.type === 'text') {
                return { ...el, content: sanitizeSlideHtml(el.content) };
              }
              if (el.type === 'shape' && el.text) {
                return { ...el, text: { ...el.text, content: sanitizeSlideHtml(el.text.content) } };
              }
              return el;
            }),
          },
        },
      };
    }),
  };
}
