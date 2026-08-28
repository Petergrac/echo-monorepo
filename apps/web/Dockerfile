# Multi-stage build: turbo prune -> pnpm install -> next build (standalone) -> slim runtime.
# Run from the monorepo root: `docker build -f apps/web/Dockerfile .`

FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.30.3 --activate
RUN npm install -g turbo@^2

# 1. Prune the monorepo down to what `web` actually needs.
FROM base AS pruner
WORKDIR /app
COPY . .
RUN turbo prune web --docker

# 2. Install pruned deps, then build (next.config.ts sets output: 'standalone').
# NEXT_PUBLIC_* vars and next.config.ts's rewrites() are resolved at `next build`
# time and baked into the output — setting them only as container env (below) has
# no effect, so they must arrive here as build args instead.
FROM base AS installer
WORKDIR /app
ARG NEXT_PUBLIC_API_URL_PRODUCTION
ARG NEXT_PUBLIC_API_URL_DEVELOPMENT
ARG NEXT_PUBLIC_WS_URL
ENV NEXT_PUBLIC_API_URL_PRODUCTION=$NEXT_PUBLIC_API_URL_PRODUCTION
ENV NEXT_PUBLIC_API_URL_DEVELOPMENT=$NEXT_PUBLIC_API_URL_DEVELOPMENT
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
ENV NODE_ENV=production
RUN pnpm turbo run build --filter=web...

# 3. Slim, non-root runtime image — just the standalone server + static assets.
FROM node:20-alpine AS runner
WORKDIR /app
RUN addgroup --system --gid 1001 nextjs && adduser --system --uid 1001 nextjs

COPY --from=installer /app/apps/web/public ./apps/web/public
COPY --from=installer --chown=nextjs:nextjs /app/apps/web/.next/standalone ./
COPY --from=installer --chown=nextjs:nextjs /app/apps/web/.next/static ./apps/web/.next/static

USER nextjs
ENV NODE_ENV=production
ENV PORT=3001
# Next's standalone server binds to $HOSTNAME if set — Docker sets it to the
# container id by default, which resolves to the container's own IP, not
# loopback, breaking in-container healthchecks against 127.0.0.1.
ENV HOSTNAME=0.0.0.0
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3001)+'/',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "apps/web/server.js"]
