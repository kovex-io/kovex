# Build context: this folder, after `pnpm vendor` (packs @kovex/core and @kovex/build into vendor/) and `pnpm install`
# (writes pnpm-lock.yaml). The install below refuses to run without the lockfile.
ARG NODE_IMAGE=node:22.18-alpine
ARG PNPM_VERSION=10.34.6

# Build stage: every dependency, the Prisma client, the page bundle and the server bundle from `kovex build`.
FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
WORKDIR /app
RUN npm install -g pnpm@${PNPM_VERSION}
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec prisma generate && pnpm build

# Production dependencies only: the Prisma CLI that applies migrations at start, and better-sqlite3's native addon,
# which the bundle loads from node_modules.
FROM ${NODE_IMAGE} AS production-deps
ARG PNPM_VERSION
WORKDIR /app
RUN npm install -g pnpm@${PNPM_VERSION}
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor
RUN pnpm install --frozen-lockfile --prod

FROM ${NODE_IMAGE}
WORKDIR /app
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
COPY src/config.ts ./src/config.ts
# The SQLite file lives on this volume, so it survives a new container.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_URL=file:/app/data/todos.db \
  CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Migrations first; then exec, so Node becomes PID 1 and receives SIGTERM directly from `docker stop`.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/server.mjs"]
