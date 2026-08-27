# @echo/mobile (placeholder)

Future Expo / React Native client for Echo. Not built out yet — this directory exists to
reserve the workspace slot in the monorepo (see `docs/refactor/00-monorepo-foundation.md`).

When work starts here, it will consume the same `@echo/shared` contract package (types,
enums, zod schemas) that `apps/web` and `apps/backend` use, and talk to the backend over the
same HTTP/WS API — no direct imports from `apps/backend` or `apps/web`.
