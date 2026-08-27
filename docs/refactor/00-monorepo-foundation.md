# Phase 0 — Monorepo Foundation

**Goal:** one git repo, `pnpm` workspaces orchestrated by Turborepo, apps and shared packages
in their canonical places, shared tooling. No behaviour change — pure restructuring (a
_tracer bullet_ for the whole monorepo: one thin path that builds and runs end-to-end).

**Fixes:** groundwork for CFG-1, FE-1, FE-2 and everything downstream.

---

## Target layout

```
echo-app/
├── apps/
│   ├── backend/          # was ./backend
│   ├── web/              # was ./web
│   └── mobile/           # placeholder (README only for now)
├── packages/
│   ├── shared/           # @echo/shared (filled in Phase 1)
│   └── config/           # @echo/config: tsconfig/eslint/prettier bases
├── docs/refactor/        # this plan
├── pnpm-workspace.yaml
├── turbo.json
├── package.json          # root (private, workspaces + turbo scripts)
├── tsconfig.base.json
├── .gitignore
├── .nvmrc                # node 20
└── CLAUDE.md
```

## Tasks

- [x] **Consolidate git.** Remove nested `apps/backend/.git` and `apps/web/.git`. `git init`
      at the root. Add a single root `.gitignore` (node_modules, dist, `.next`, `.turbo`,
      `coverage`, `*.env`, `openapi-spec.json`). History is not preserved (per decision).
- [x] **Move apps:** `backend → apps/backend`, `web → apps/web`. Create `apps/mobile/README.md`
      describing it as a future Expo/React Native target.
- [x] **Root `package.json`** (`private: true`) with:
      `"packageManager": "pnpm@<pinned>"`, `"engines": { "node": ">=20" }`, and turbo scripts:
      `dev`, `build`, `lint`, `test`, `typecheck`, `format`.
- [x] **`pnpm-workspace.yaml`:** `packages: [ "apps/*", "packages/*" ]`.
- [x] **`turbo.json`:** pipelines for `build` (dependsOn `^build`), `dev` (persistent, no
      cache), `lint`, `typecheck`, `test`. Declare per-app outputs (`dist/**`, `.next/**`).
- [x] **`packages/config`:** extract shared `tsconfig.base.json`, a base ESLint flat config,
      and Prettier config. Each app's `tsconfig.json` extends the base. Kill duplicated rules.
- [x] **Naming:** backend `package.json` name stays `backend`; web stays `web`. Add
      `@echo/shared` and `@echo/config` package names (packages created here, contents later).
- [x] **Path aliases:** set up `@echo/shared` resolution (workspace protocol
      `"@echo/shared": "workspace:*"`) in both apps' `package.json` (even before it has
      content) so Phase 1 can start importing immediately.
- [x] **Env strategy:** one documented `.env.example` per app; note that secrets/URLs/origins
      are env-driven (kills CFG-1's hardcoded IP at the source). Do **not** commit real `.env`.
- [x] **Local dev infra via Docker:** a `docker-compose.dev.yml` bringing up **postgres**,
      **redis**, and **mailhog** (email testing) so the app has its dependencies with one command;
      apps still run on the host via `pnpm dev`. Add `.dockerignore`. See
      [INFRA-DOCKER.md](INFRA-DOCKER.md). (Production images come in Phase 4.)
- [x] **Sanity build:** `pnpm install` at root, then `pnpm build` builds both apps;
      `pnpm dev` runs both (backend on its port, web on its port).

### Execution notes

- `pnpm install` with a fresh root lockfile resolved slightly newer versions than the old
  per-app lockfiles had pinned, which surfaced two **pre-existing, build-blocking** bugs
  unrelated to the restructuring — fixed as part of getting `pnpm build` green:
  - `@nestjs-modules/mailer@2.3.7`'s export map dropped the `dist/` segment from subpath
    exports; `apps/backend/src/common/mailer/mailer.module.ts` imported
    `@nestjs-modules/mailer/dist/adapters/handlebars.adapter` → now
    `@nestjs-modules/mailer/adapters/handlebars.adapter`.
  - `apps/web/src/components/post/post-detail/ReplyItem.tsx`'s `editMutation` built two
    differently-typed request bodies inline in a ternary (`parentReplyId: string` vs
    `string | null`), which newer TS/axios type inference no longer unified into one
    `MutationFunction` type. Fixed by hoisting a single explicitly-typed `payload` object.
- Wiring up root `pnpm lint`/`pnpm typecheck` (new for this repo — neither ran cleanly before)
  surfaced more pre-existing issues, logged in
  [ERROR-CATALOG.md](ERROR-CATALOG.md). Two were cheap/no-behavior-risk and fixed immediately:
  **HY-7** (`chat.controller.spec.ts` imported a controller path that had moved to
  `controllers/`, plus an unmocked `MessagesService` dependency) and **HY-8** (`test/**/*` was
  missing from `tsconfig.json`'s `include`, so ESLint's project service couldn't parse
  `app.e2e-spec.ts`). Two are intentionally left open, tracked in the catalog:
  **WS-3** (`chat.gateway.ts`'s `any`-typed room lookups — the whole function is replaced by
  the Redis-backed presence rewrite in Phase 4, so fixing the type now would be thrown away)
  and **FE-9** (six `react-hooks/set-state-in-effect` sites across web components — real UI
  behavior changes that need a browser check, deferred to Phase 8).
- The CORS hardcoded-LAN-IP fix (**CFG-1**) was pulled forward from Phase 8 since Phase 0's
  own acceptance criteria requires no hardcoded hosts in `main.ts`; done via a new
  `CORS_ORIGINS` env var (comma-separated, falls back to `FRONTEND_URL`).
- `openapi-spec.json`'s write path (`join(__dirname, '..', 'openapi-spec.json')`) was audited
  and left unchanged — it already resolves inside `apps/backend/` (one level up from `dist/`
  or `src/`), not outside the app, in both dev and prod; the root `.gitignore` covers it.

## Turborepo pipeline (reference)

```jsonc
// turbo.json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build":     { "dependsOn": ["^build"], "outputs": ["dist/**", ".next/**"] },
    "typecheck": { "dependsOn": ["^build"] },
    "lint":      {},
    "test":      { "dependsOn": ["^build"] },
    "dev":       { "cache": false, "persistent": true }
  }
}
```

## Acceptance criteria

- [x] One `.git` at the root; no nested `.git` under `apps/*`.
- [x] `pnpm install && pnpm build` succeed from the root.
- [x] `pnpm lint` and `pnpm typecheck` succeed from the root **except** two intentionally
      deferred, pre-existing items tracked in [ERROR-CATALOG.md](ERROR-CATALOG.md): `WS-3`
      (fixed together with Phase 4's presence rewrite) and `FE-9` (needs a browser check,
      deferred to Phase 8).
- [x] Both apps run via `pnpm dev` with **no code/behaviour change** vs today (two pre-existing,
      build-blocking bugs unrelated to the move were fixed — see Execution notes above).
- [x] No hardcoded hosts/IPs remain in `main.ts` CORS (moved to env; final hardening in Phase 6).

## Notes / gotchas

- The web app is Next 16 + React 19; the backend is Nest 11 + CommonJS. Keep their
  `tsconfig`s separate (module systems differ) but share compiler strictness via the base.
- `apps/backend` currently writes `openapi-spec.json` to `..` in dev — repoint it to a stable
  path inside the app and gitignore it.
- Don't start moving types into `@echo/shared` yet — that's Phase 1. Keep this phase to
  structure only so it's easy to verify "nothing changed."
