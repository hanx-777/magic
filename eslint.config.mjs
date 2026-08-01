import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// The AI SDK must be reached only through callLLM / streamLLM in lib/ai/llm.ts
// (#1003). Static and namespace imports are handled by
// @typescript-eslint/no-restricted-imports further down; a DYNAMIC import is an
// ImportExpression, which no-restricted-imports cannot see, so it needs
// no-restricted-syntax. That key is configured per-block and flat config replaces
// rule options rather than merging them, so the ban lives here and is spread into
// every block that sets the key, instead of one repo-wide block that would
// silently drop those blocks' own module boundaries.
const AI_SDK_DYNAMIC_IMPORT_BAN = [
  {
    selector: "ImportExpression > Literal[value='ai']",
    message:
      "Call the model through callLLM / streamLLM in @/lib/ai/llm instead of importing the AI SDK dynamically. A dynamic import('ai') reaches the same generateText / streamText and skips usage accounting, the LLM_THINKING_DISABLED kill switch and per-provider thinking resolution.",
  },
  {
    selector: "ImportExpression > TemplateLiteral > TemplateElement[value.cooked='ai']",
    message:
      'Call the model through callLLM / streamLLM in @/lib/ai/llm instead of importing the AI SDK dynamically (template-literal form of the same bypass).',
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Our own @openmaic/* packages: lint the source, skip build output and
    // installed deps.
    'packages/@openmaic/*/dist/**',
    'packages/@openmaic/*/node_modules/**',
    // Claude Code local files:
    '.claude/**',
    '.superpowers/**',
    '.worktrees/**',
    '.scratch/**',
    // Playwright e2e tests (not React code):
    'e2e/**',
  ]),
  {
    rules: {
      // Dynamic AI-generated image URLs from various providers are incompatible
      // with next/image (requires known dimensions and whitelisted domains).
      '@next/next/no-img-element': 'off',
      // Allow unused vars/args prefixed with _ (common convention for intentionally
      // unused destructured values, callback params, etc.)
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  },
  // Package boundary (machine-enforced): @openmaic/renderer is a standalone,
  // app-agnostic package. It must never reach back into the host app through
  // the `@/…` path alias, so a deadline can't punch a "temporary"
  // store/undo/media dependency through the package API. Host concerns
  // (document + undo ownership, media resolution, i18n, hotkeys) are injected
  // via props/callbacks instead.
  //
  // Policy: the package must contain NO `@/…` path-alias string at all. `@/` is
  // exclusively the host-app import alias, and the package authors zero such
  // strings, so we match the string prefix wherever it appears rather than
  // chasing individual call shapes. This is complete against every single-literal
  // module-reference form — static / `import type` / `export … from`, dynamic
  // `import()`, `require()`, `require.resolve()`, `import.meta.resolve()`, their
  // computed-property (`require['resolve']`) and template-literal variants, and
  // string-concatenation operands (`'@/lib/' + x`) — because all of them contain
  // a `@/` literal. One rule, one report per violation.
  //
  // Out of scope (undecidable by lint, evasion-only): a specifier assembled
  // entirely from non-`@/` pieces (`'@' + '/x'`, a variable) and relative parent
  // escapes (`../../app`). Those are caught by building/publishing the package in
  // isolation (only `@openmaic/dsl` + declared peers external), not by this rule.
  {
    files: ['packages/@openmaic/renderer/**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...AI_SDK_DYNAMIC_IMPORT_BAN,
        {
          selector: 'Literal[value=/^@\\//]',
          message:
            '@openmaic/renderer must not reference a host-app path (@/…). This package authors no `@/…` strings — depend only on @openmaic/dsl and declared peers, and inject host concerns (stores, undo, media resolution, i18n, hotkeys) via props/callbacks.',
        },
        {
          selector: 'TemplateElement[value.cooked=/^@\\//]',
          message:
            '@openmaic/renderer must not reference a host-app path (@/…) in a template literal. Depend only on @openmaic/dsl and declared peers; inject host concerns via props/callbacks.',
        },
      ],
    },
  },
  // Package boundary (machine-enforced): @openmaic/storage is a standalone,
  // app-agnostic persistence package. Same policy as the @openmaic/renderer
  // boundary above — it must contain NO `@/…` host-app path-alias string, so a
  // deadline can't punch a "temporary" host dependency through the package API.
  // It depends only on @openmaic/dsl; host wiring (which store persists where)
  // lives in the app, which imports the package, never the reverse.
  {
    files: ['packages/@openmaic/storage/**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...AI_SDK_DYNAMIC_IMPORT_BAN,
        {
          selector: 'Literal[value=/^@\\//]',
          message:
            '@openmaic/storage must not reference a host-app path (@/…). This package authors no `@/…` strings — depend only on @openmaic/dsl. The app wires its stores through the package, not the reverse.',
        },
        {
          selector: 'TemplateElement[value.cooked=/^@\\//]',
          message:
            '@openmaic/storage must not reference a host-app path (@/…) in a template literal. Depend only on @openmaic/dsl.',
        },
      ],
    },
  },
  // Single LLM entry point (machine-enforced): server-side model calls go through
  // `callLLM` / `streamLLM` in lib/ai/llm.ts. That wrapper is where usage
  // accounting (`recordUsage`), the `LLM_THINKING_DISABLED` kill switch, and
  // per-provider thinking resolution live — a direct `generateText` / `streamText`
  // silently opts out of all three, and the opt-out is invisible at the call site.
  // The PBL v2 runtime drifted exactly this way (#1003): five direct calls meant
  // zero usage records for the busiest traffic in the product, plus three
  // different meanings for one thinking config.
  //
  // The rule uses the @typescript-eslint variant deliberately, keeping the base
  // `no-restricted-imports` key free: flat config REPLACES a rule's options per
  // key rather than merging them, so a future boundary rule on the base key
  // won't silently drop this one.
  //
  // Every reachable import form is covered, verified by feeding each one to
  // eslint rather than assumed:
  //   - `import { streamText } from 'ai'`  → this rule
  //   - `import * as ai from 'ai'`         → this rule too; ESLint reports a
  //     namespace import when `importNames` is set, since the namespace would
  //     carry the restricted name
  //   - `require('ai')`                    → the repo-wide
  //     `@typescript-eslint/no-require-imports` (inherited from
  //     eslint-config-next/typescript) already forbids require() anywhere
  //   - `await import('ai')`               → the no-restricted-syntax block below
  // An `eslint-disable` comment defeats any of them, which is the point: the
  // bypass has to be written down where a reviewer sees it.
  //
  // Scope is every linted source extension, matching the module-boundary blocks
  // above — NOT just ts/tsx. An earlier revision guarded only ts/tsx, which left
  // `app/api/route.js` and `scripts/*.mjs` free to import the SDK; review caught
  // it. tests/lint-llm-entry-guard.test.ts pins the whole matrix so the scope
  // cannot quietly narrow again.
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    ignores: [
      // The entry point itself.
      'lib/ai/llm.ts',
      // Offline harnesses and a test whose subject IS the SDK: not server request
      // paths, nothing to account for, and the integration test must be able to
      // call the raw SDK to assert what the wrapper is built on.
      'tests/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'ai',
              importNames: ['generateText', 'streamText'],
              message:
                'Call the model through callLLM / streamLLM in @/lib/ai/llm instead of the AI SDK directly — that is where usage accounting, the LLM_THINKING_DISABLED kill switch, and per-provider thinking resolution are applied. Both wrappers pass every SDK option straight through, and take an optional per-call thinking config.',
            },
          ],
        },
      ],
    },
  },
  // Same boundary, dynamic form. This block cannot match the files of the five
  // blocks above that also set no-restricted-syntax (flat config replaces rule
  // options per key, so it would drop their module boundaries), hence the ignores.
  // Every ignored directory is nonetheless covered, and covered by a rule rather
  // than by an argument:
  //   - packages/@openmaic/renderer, packages/@openmaic/storage — the same
  //     AI_SDK_DYNAMIC_IMPORT_BAN is spread into their own blocks above. An earlier
  //     revision left them out on the reasoning that they are built in isolation
  //     against @openmaic/dsl; review showed `void import('ai')` under the renderer
  //     source path passing lint, which is exactly why that reasoning was not good
  //     enough.
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    ignores: [
      'lib/ai/llm.ts',
      'tests/**',
      // Blocks above that configure no-restricted-syntax for their own boundary.
      'packages/@openmaic/renderer/**',
      'packages/@openmaic/storage/**',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...AI_SDK_DYNAMIC_IMPORT_BAN],
    },
  },
]);

export default eslintConfig;
