import sanitizeHtml from 'sanitize-html';

/**
 * LLM-generated slide text/shape-label HTML renders on the STUDENT page's
 * own origin via `dangerouslySetInnerHTML` (@openmaic/renderer's
 * BaseTextElement) — unlike the Ultra Interaction widget HTML, which is
 * confined to a sandboxed null-origin iframe, this has no isolation of its
 * own. A prompt-injected or simply malformed LLM response could otherwise
 * plant a stored XSS that runs in every student's session. Sanitize to a
 * tight allowlist before this content is ever persisted.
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
