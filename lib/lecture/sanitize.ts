import sanitizeHtml from 'sanitize-html';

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
