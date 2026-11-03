# Echo

Echo is a Twitter/X-style social app — posts, replies, reposts, likes, follows, real-time
chat, and notifications. This repo (`echo-app`) is a from-scratch rewrite of two earlier
projects by the same author, `echo-web` and `echo-backend`, both under the GitHub account
[Petergrac](https://github.com/Petergrac). All three repos are public. This rewrite moves
everything into a single pnpm/Turborepo monorepo with a shared type contract, a proper
multi-instance real-time layer, and a Next.js BFF instead of a thin client.

## Stack

- **Backend** — NestJS, PostgreSQL (TypeORM, `synchronize: true`, no migration files by
  design), Redis (cache, presence, WebSocket tickets, BullMQ), Socket.IO with the Redis adapter,
  Cloudinary for media.
- **Web** — Next.js (App Router), Server Components as the default, TanStack Query for
  client-side data, Zustand for ephemeral UI state.
- **Shared** — `@echo/shared`, a framework-free package with the request/response types,
  enums, and zod schemas both apps import from, so the contract only lives in one place.

## Repo layout

```text
apps/
  backend/    NestJS API + WebSocket gateways
  web/        Next.js app
  mobile/     placeholder, not built out yet
packages/
  shared/     @echo/shared — API contract (types, enums, zod schemas)
  config/     shared tsconfig/eslint/prettier bases
```

`apps/web` and `apps/backend` never import from each other directly — they only talk through
`@echo/shared` and HTTP/WebSocket.

## Running it locally

Requirements: Node ≥ 20, pnpm, Docker.

1. Install dependencies from the repo root:

   ```bash
   pnpm install
   ```

2. Copy the env files and fill in real values (Cloudinary keys, a JWT secret, etc.):

   ```bash
   cp apps/backend/.env.example apps/backend/.env
   cp apps/web/.env.example apps/web/.env.local
   ```

3. Start Postgres, Redis, and Mailhog for local dev:

   ```bash
   docker compose -f docker-compose.dev.yml up -d
   ```

4. Run everything through Turborepo:

   ```bash
   pnpm dev
   ```

The backend listens on `:3000`, the web app on `:3001`, Mailhog's inbox UI is at `:8025`.

### Full production-shaped stack

`docker compose up --build` (the root `docker-compose.yml`) builds production images and runs
the backend behind nginx at `:8080`, with Postgres and Redis in the same stack. Socket.IO uses
its native in-memory adapter; set `WS_DISTRIBUTED=true` only if you later add a second backend
instance.

## Scripts

All scripts run through Turborepo from the repo root: `pnpm dev`, `pnpm build`, `pnpm lint`,
`pnpm test`, `pnpm typecheck`, `pnpm format`.

## Notes

The schema is driven directly from TypeORM entities with `synchronize: true` — there are no
migration files, and none should be added. This was a deliberate call for this project, not an
oversight.
