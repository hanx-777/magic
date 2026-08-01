# MAGIC runs as a single long-lived Node process with a persistent volume, not
# as serverless functions. That is a deliberate architectural choice, not a
# packaging detail: knowledge points and (from P1) student submissions live in
# SQLite at $MAGIC_DB_PATH, and content generation takes 2.5-5 minutes per
# knowledge point — longer than a serverless function may run. A container with
# a mounted volume gives both a writable database and an unbounded request.

# ---- Stage 1: Base ----
FROM node:22-alpine AS base

RUN apk add --no-cache libc6-compat
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

WORKDIR /app

# ---- Stage 2: Dependencies ----
FROM base AS deps

# better-sqlite3 is a native addon: alpine is musl, so the prebuilt glibc
# binaries do not apply and it is compiled from source here.
RUN apk add --no-cache python3 build-base g++

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ ./packages/

RUN pnpm install --frozen-lockfile

# ---- Stage 3: Builder ----
FROM base AS builder

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages ./packages
COPY . .

RUN pnpm build

# ---- Stage 4: Runner ----
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
# Keep the database on the mounted volume, not in the image layer.
ENV MAGIC_DB_PATH=/data/magic.db

RUN apk add --no-cache libc6-compat

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Seed content: knowledge points shipped in the repo are imported into the
# database on first start for any id it does not already have (see
# lib/kp/store.ts). The database always wins afterwards.
COPY --from=builder --chown=nextjs:nodejs /app/content ./content
# next build does not trace native addons into standalone; copy the built
# module so `require('better-sqlite3')` resolves at runtime.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.pnpm ./node_modules/.pnpm
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/better-sqlite3 ./node_modules/better-sqlite3

# Declared so `docker run` without -v still starts; mount a real volume here
# (`-v magic-data:/data`) or every restart begins from the seed content again.
RUN mkdir -p /data && chown nextjs:nodejs /data
VOLUME ["/data"]

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
