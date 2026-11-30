# Build stage as examples/docker/Dockerfile: local tarballs packed by kovex/pack.sh, installed with pnpm, bundled with `kovex build`.
FROM node:22.18-alpine AS build
WORKDIR /app
ARG PNPM_VERSION=10.34.6
RUN npm install -g pnpm@${PNPM_VERSION}
COPY kovex/ ./
RUN pnpm install --frozen-lockfile
RUN mkdir public && pnpm exec kovex build server.ts

# Runtime stage: the bundle plus the MySQL driver at the version and lockfile of the raw server, which the bundle loads from node_modules.
FROM node:22.18-alpine
WORKDIR /app
COPY raw/package.json raw/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY assets ./assets
RUN mkdir -p public/assets && cp assets/app.js public/assets/app.js && node assets/generate-big.mjs public/assets/big.bin
ENV HOST=0.0.0.0 NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "dist/server.mjs"]
