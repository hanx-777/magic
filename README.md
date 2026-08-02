# MAGIC

A verifiable programming learning platform for a Data Structures & Algorithms course — every submission is really executed, every error is attributed to a specific knowledge point.

[简体中文](./README-zh.md) (primary — this project targets a Chinese-language audience; the Chinese README is kept more current)

For what the project is and how the pieces fit together, see [PROJECT_OVERVIEW.md](./PROJECT_OVERVIEW.md); for what was reused, rebuilt or newly written and the honest list of known gaps, see [DELIVERY.md](./DELIVERY.md).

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
pnpm install           # also builds 3 workspace packages (@openmaic/dsl, storage, renderer)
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

## Identity and class

Two roles, told apart by which code was entered (see `middleware.ts`, `lib/auth/session.ts`):

| Variable | Opens |
|---|---|
| `TEACHER_CODE` | `/teach` (authoring/publishing), `/teach/roster`, `/teach/class` |
| `CLASS_CODE` | `/learn` — students also enter a **student number**, which must already be on the roster |
| `SESSION_SECRET` | Optional. Signs the session cookie; generated and stored automatically if unset |

Setting `TEACHER_CODE` and `CLASS_CODE` is enough — the signing key is generated on first start and kept in the database, where students have no way to read it. It is never derived from a code anyone types: when the key was the class code, any student could mint themselves a teacher session.

**With none of these set the deployment is completely open**, and anyone who reaches it can trigger LLM generation (real money every time) and overwrite knowledge points. A standing banner marks that state. Fine to leave unset locally.

Flow: teacher enters with `TEACHER_CODE` → imports a roster at `/teach/roster` (paste `number,name` per line) → students enter with `CLASS_CODE` plus their own number. A number that isn't on the roster is rejected; self-enrolment is deliberately not offered, since one typo would otherwise corrupt the class data. Re-importing updates names without creating duplicate students, so existing records stay attached. Removing a student **disables** them rather than deleting: they can no longer sign in, but their submitted work stays in the class records and the action can be undone.

**A student number is not an anti-cheating mechanism.** It is not a secret and one student can enter another's. It is enough to separate and attribute the work of a cooperating class, which is what a small trial needs — don't treat these records as proof of authorship for grading without corroboration.

## Bring-your-own problems, and topic requests

Students are no longer limited to what the teacher pre-published:

- **Exercise walkthrough** (`/learn/ask`): a student pastes a problem they're stuck on. The first tier restates the problem and gives the approach, the steps and self-checks — **without the final answer**. A separate, recorded click reveals the full worked solution. The two tiers are enforced server-side, not by hiding half a payload in the UI. Every question is saved; students can revisit them and the teacher can read them.
- **Topic requests** (on `/learn`): a student submits "I want to learn X". Differently-written forms of the same topic collapse onto one row with a vote count (one vote per student). The teacher works the queue at `/teach/requests` sorted by demand; 生成并发布 prefills the existing generate flow, and publishing resolves the request so the student sees a link to it.

Both work with **zero published knowledge points** — which is exactly the state a class is in on day one.

Two things worth stating plainly: an AI walkthrough of a problem the student brought in **cannot be verified by the judge** the way the built-in exercise can, so it shows a confidence level and a standing disclaimer; and revealing the full solution is **recorded** — `/teach/class/questions` shows an explanation-only vs solution-revealed split. That is deliberately visibility rather than a block, since a block just moves the behaviour to a chatbot the teacher cannot see. `EXPLAIN_ALLOW_SOLUTION=false` turns the second tier off entirely.

## Learning records

Every concept-check submission and every code run is stored in `data/magic.db`, so a refresh, a different device, or a closed browser loses nothing — reopening a knowledge point restores the previous answers and code. A failed submission is buffered locally behind an "unsynced" badge and retried automatically once the network returns.

`/teach/class` shows, per knowledge point: how many students started, how many finished the lecture, the average concept-check score, and how many solved the exercise. Opening one shows **per-question accuracy with the distribution across options** (which is what tells a teacher what to reteach), the full roster **including students who never started**, and the code-submission stream newest first with the code expandable. CSV export is in the corner.

## Deployment

MAGIC deploys as a **single long-lived Node container with a persistent volume**, not as serverless functions. That is an architectural choice, not a packaging detail: knowledge points live in SQLite (needs a writable disk), and one content generation run takes 2.5–5 minutes (longer than a serverless function may run).

```bash
docker build -t magic .
docker volume create magic-data
docker run -d -p 3000:3000 \
  -v magic-data:/data \
  -e DEEPSEEK_API_KEY=sk-... \
  -e DEFAULT_MODEL=deepseek:deepseek-v4-pro \
  -e TEACHER_CODE=teacher-code \
  -e CLASS_CODE=class-code \
  magic
```

**Mounting `/data` is required.** Without it every restart falls back to the seed content in the repo and anything the teacher published is lost. The database path is controlled by `MAGIC_DB_PATH` (`/data/magic.db` in the container, `./data/magic.db` for local development).

`content/knowledge-points/*.json` is a **seed source and an export target**: on first start, any id not already in the database is imported. After that the database is the source of truth and the repo's JSON never overwrites it again.

## Tests

```bash
pnpm test        # unit tests (vitest)
pnpm test:e2e     # e2e tests (playwright; run `npx playwright install chromium` first)
pnpm lint
pnpm build
```

## License

MIT License, Copyright (c) 2026 THU-MAIC. See [LICENSE](./LICENSE).
