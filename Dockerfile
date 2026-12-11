# syntax=docker/dockerfile:1

# ---- Build: install, test-free build of the web app and the server bundle ----
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable

# Install dependencies first so this layer is cached until a manifest changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/game-sdk/package.json packages/game-sdk/
COPY packages/quiz/package.json packages/quiz/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ---- Runtime: the server bundle needs no node_modules ----
FROM node:22-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    WEB_DIST=/app/web \
    MIGRATIONS_DIR=/app/drizzle
WORKDIR /app
# Coolify's health check runs curl or wget inside the container.
RUN apt-get update && apt-get install -y --no-install-recommends wget && rm -rf /var/lib/apt/lists/*

COPY --from=build --chown=node:node /repo/apps/server/dist ./dist
COPY --from=build --chown=node:node /repo/apps/server/drizzle ./drizzle
COPY --from=build --chown=node:node /repo/apps/web/dist ./web

USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--enable-source-maps", "dist/index.js"]
