# Infrastructure & Docker

Cross-cutting containerization plan. Docker is built up **incrementally** across phases — this
doc is the single reference; individual phases add the pieces they need.

Governed by [`/CLAUDE.md`](../../CLAUDE.md). The driving requirement is that the app must run as
**N interchangeable instances** (see Phase 4), and Docker is how we run and *test* that locally.

---

## Why containers here

- **Reproducible dev env.** Postgres + Redis + mail catcher come up with one command; no "works
  on my machine."
- **Multi-instance is testable.** The only honest way to verify the Redis Socket.IO adapter and
  Redis-backed presence (Phase 4) is to run **2+ backend replicas behind a load balancer** and
  watch a message cross instances. Compose gives us exactly that.
- **Parity.** The same multi-stage images run in CI and prod.

## Services (target compose topology)

```text
┌─────────────┐     ┌──────────────────────────────┐
│    web      │     │            nginx (LB)         │  sticky sessions / ws upgrade
│ (Next.js)   │────▶│   ─ backend #1  ─ backend #2   │──┐
└─────────────┘     └──────────────────────────────┘  │
                                                        ├─▶ postgres
                          redis  ◀───────────────────────┤   (data)
                     (cache, adapter pub/sub,            │
                      presence, tickets, BullMQ)  ◀──────┘
                          mailhog (dev email)
```

## What each phase adds

| Piece | Introduced in | Notes |
|---|---|---|
| `docker-compose.dev.yml` (postgres, redis, mailhog) | Phase 0 | dev dependencies only; apps run on host via `pnpm dev` |
| `.dockerignore`, `.env.example` per app | Phase 0 | keep build context lean; document env |
| Multi-stage `Dockerfile` — backend | Phase 4 | `turbo prune --scope=backend --docker` → install → `nest build` → slim runtime (`node dist/main`), non-root, healthcheck on `/health` |
| Multi-stage `Dockerfile` — web | Phase 4 | Next.js `output: 'standalone'`; copy `.next/standalone` + `static`; non-root |
| `docker-compose.yml` (full stack incl. **2 backend replicas + nginx**) | Phase 4 | the multi-instance acceptance-test rig |
| Production hardening (image scan, pinned digests, read-only fs, resource limits) | Phase 8 | final pass |

## Multi-instance gotcha — Socket.IO + load balancer

The Redis adapter makes **broadcasts** cross instances, but it does **not** remove the need for
**session affinity** on the HTTP long-polling transport: the polling handshake and its follow-up
requests must reach the **same** node. So either:

- configure the LB for **sticky sessions** (nginx `ip_hash` or a cookie-based upstream), **or**
- force **`transports: ['websocket']`** on the client (Echo currently uses
  `['websocket','polling']`) so there's no polling session to pin.

Document whichever we choose; the compose nginx config must match it. This is a real reason the
multi-instance test belongs in Phase 4, not just "later."

## Conventions

- **Multi-stage builds**, Alpine or distroless runtime, **non-root** user, `HEALTHCHECK`.
- **`turbo prune`** to build only the target app's dependency subset (fast, cache-friendly in a
  pnpm monorepo) — don't copy the whole repo into each image.
- **No secrets baked into images.** Everything via env / compose `env_file`. `.env` is
  gitignored; `.env.example` is committed.
- **Healthchecks** wired to the backend `/health` (Terminus) and a web ping; compose
  `depends_on: { condition: service_healthy }` so startup order is correct.
- **Postgres & Redis pinned** to major versions; named volumes for data.

## Acceptance (tied to Phase 4)

- `docker compose up` brings up postgres, redis, 2 backend replicas, nginx, web.
- A message sent via replica #1 reaches a participant connected through replica #2.
- "Online users" is identical regardless of which replica answers.
- Killing one backend replica does not drop the other's sockets or corrupt presence (TTL heals).
