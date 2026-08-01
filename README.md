# MAGIC

A verifiable programming learning platform for a Data Structures & Algorithms course — every submission is really executed, every error is attributed to a specific knowledge point.

[简体中文](./README-zh.md) (primary — this project targets a Chinese-language audience; the Chinese README is kept more current)

## What this is

MAGIC has two parts:

1. **Student side — knowledge-point learning and exercise in one place.** `/learn` lists published knowledge points; `/learn/[kpId]` is one continuous page: a real, playable PPT-style lecture (spotlight/laser/whiteboard "课堂动作", single narrator, no audio — narration renders as on-screen captions; some knowledge points include one Ultra Interaction widget scene — an LLM-generated self-contained interactive page running in a sandboxed iframe) → visualization → concept check → coding exercise, in that order. Submitted Python code actually runs in the browser (Pyodide in a Web Worker), and judging is deterministic — the same code against the same test cases produces byte-identical results every time.
2. **Teacher side — a lesson-prep assistant.** `/teach` lets a teacher type a knowledge point; a single teaching-assistant AI role drafts the explanation structure, examples, common misconceptions, a coding exercise, and **two genuinely independent lecture decks** — the one students see, and a separate rehearsal deck for the teacher (misconceptions and pacing notes as slides, never shown to students). The preview has a "student / teacher" tab toggle. Confirming publishes it — the content immediately appears on the corresponding student page.

This repo is a fork of [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) (MIT, © THU-MAIC). The first pass subtracted it down around its already-verified in-browser code execution technique (Pyodide/WASM), its multi-LLM-provider abstraction, and some UI primitives — removing voice (TTS/ASR), PBL, video export, image generation, document parsing, and the multi-agent classroom roster. User feedback on that pass was that it had also thrown away OpenMAIC's actual interaction layer — the slide presentation engine, in-lecture actions (highlight/reveal/whiteboard), and the Ultra Interaction widgets — so a second pass restored those three pieces as-is (reusing `@openmaic/renderer`'s real PPT canvas, all four original widget types), while keeping voice removed and the multi-agent roster collapsed to one role, and giving student/teacher sides independent presentation flows. See [DELIVERY.md](./DELIVERY.md) for a full breakdown of what's reused, rebuilt, newly written, and known gaps.

LICENSE and copyright notice are preserved unchanged (MIT, © THU-MAIC).

## Quick start

```bash
git clone <this-repo>
cd <this-repo>
corepack enable pnpm   # if pnpm isn't already available
pnpm install           # also builds 6 workspace packages (@openmaic/dsl, etc.)
cp .env.example .env.local
```

Edit `.env.local` with at least one LLM provider key. Default provider is DeepSeek:

```env
DEEPSEEK_API_KEY=sk-...
DEFAULT_MODEL=deepseek:deepseek-v4-pro
```

Other OpenAI-compatible providers (OpenAI, Anthropic, Google, Qwen, GLM, Ollama, ...) are also supported — see `lib/ai/providers.ts`.

```bash
pnpm dev
```

Open `http://localhost:3000` and pick either part.

**Set `ACCESS_CODE` before any public deployment.** `/teach` and `/api/kp/publish` have no login of any kind beyond this one environment variable (see `middleware.ts`). Without it, anyone who can reach the deployed URL can trigger LLM generation (a real cost every time) and publish or overwrite any knowledge point. Fine to leave unset for local development.

## Tests

```bash
pnpm test        # unit tests (vitest)
pnpm test:e2e     # e2e tests (playwright; run `npx playwright install chromium` first)
pnpm lint
pnpm build
```

## License

MIT License, Copyright (c) 2026 THU-MAIC. See [LICENSE](./LICENSE).
