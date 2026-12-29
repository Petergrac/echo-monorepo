# Multi-stage build: turbo prune -> pnpm install -> nest build -> slim runtime.
# Run from the monorepo root: `docker build -f apps/backend/Dockerfile .`

FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.30.3 --activate
RUN npm install -g turbo@^2

# 1. Prune the monorepo down to what `backend` actually needs.
FROM base AS pruner
WORKDIR /app
COPY . .
RUN turbo prune backend --docker

# 2. Install pruned deps, then build with the full pruned source.
FROM base AS installer
WORKDIR /app
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
RUN pnpm turbo run build --filter=backend...

# 3. Slim, non-root runtime image.
FROM base AS runner
WORKDIR /app
RUN addgroup --system --gid 1001 nestjs && adduser --system --uid 1001 nestjs
COPY --from=installer /app .
USER nestjs

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/live',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "apps/backend/dist/main.js"]
