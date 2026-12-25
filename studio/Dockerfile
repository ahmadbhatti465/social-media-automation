FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS runner
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prompts ./prompts
# Same non-root user as the worker, so both can write to the shared media volume.
RUN mkdir -p media .next/cache && chown node:node media .next/cache
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# Background agent worker (BullMQ). Runs TypeScript directly; shares the builder's node_modules.
FROM node:22-bookworm-slim AS worker
# Scheduled production renders video here. The bundled ffmpeg has no text overlay, so use Debian's.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production FFMPEG_PATH=/usr/bin/ffmpeg
COPY --from=builder /app ./
RUN mkdir -p media && chown node:node media
# Audit L4: drop privileges — the worker runs untrusted agent output and should
# never be root. The node image ships a non-root `node` user; it only needs to
# read /app (world-readable) and write to /app/media and /tmp (render scratch).
USER node
CMD ["npx", "tsx", "worker/index.ts"]
