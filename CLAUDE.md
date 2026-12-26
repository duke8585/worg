# CLAUDE.md

Shared conventions and working style live in `~/devel/house-style/STYLE-GUIDE.md` (**Tier 2 — personal / authenticated PWA app**). Account-specific notes belong in the gitignored `CLAUDE.local.md`.

## Layout

- `shared/` — Pure domain logic shared by the SPA and Worker: exercise library (`exercise.ts`, `fillers.ts`), block kinds (`kinds/`), workout documents/ops/upcast (`workout/`), programs/progress/overrides (`program/`), and the wall-clock runner state machine (`runner/`).
- `worker/` — Cloudflare Worker entry (`index.ts`), Hono REST API (`app.ts`), allowlist OAuth + sliding session cookies (`auth.ts`, `session.ts`), MCP server + OAuth approval (`mcp.ts`, `oauth.ts`), and single-owner D1 stores (`exercises.ts`, `workouts.ts`, `programs.ts`, `sessions.ts`).
- `src/` — React 19 SPA: top bar & router (`App.tsx`, `lib/router.ts`), offline snapshot & identity stores (`store/`), workout builder (`builder/`), workout runner (`runner/`), pages (`pages/`), and shared UI components (`components/`).
- `migrations/` — Additive D1 SQL migrations.
- `test/` — Vitest unit and Miniflare Worker tests (`test/boundaries.test.ts` enforces D1 table ownership).
- `docs/` — User and design documentation (`how-it-works.md`, `mcp.md`, `DEPLOY.md`, `design/`).

## Commands

- `npm run dev` — Local Vite + Worker dev server (`http://localhost:8789`, auto-copies `wrangler.example.jsonc` and `.dev.vars.example` if missing, applies local D1 migrations).
- `npm run seed` — Populate local dev D1 with the exercise library, workouts, and programs.
- `npm run check` (alias `npm run typecheck`) — TypeScript checks across app, worker, node, and test configs.
- `npm run lint` / `npm run format` / `npm run fix` — Biome lint and formatting.
- `npm test` — Run Vitest suite (includes Miniflare D1/KV Worker tests).
- `npm run build` — Build SPA and Worker bundle.
- `npm run db:migrate:stg` / `npm run deploy:stg` — Staging D1 migrations and deploy (requires `env.stg` in `wrangler.jsonc`).
- `npm run db:migrate:remote` / `npm run deploy` — Production D1 migrations and deploy.

## App-specific invariants

- **Enforced module boundaries (`biome.json` + `test/boundaries.test.ts`):**
  - Import block kinds only through `shared/kinds/registry.ts` (never individual kind modules directly).
  - Read stored workout/program docs only via `readDoc` (`shared/workout/upcast.ts`) and `readProgramDoc` (`shared/program/doc.ts`).
  - Only `worker/workouts.ts` writes `workouts`, `workout_revisions`, and `workout_exercises`; only `worker/programs.ts` writes `programs`.
- **MCP parity:** REST routes (`worker/app.ts`) and MCP tools (`worker/mcp.ts`) both delegate to the same stores (`workoutStore`, `programStore`, `exercises.ts`, `sessions.ts`).
- **Config & privacy:** `wrangler.jsonc`, `.dev.vars`, and `CLAUDE.local.md` are gitignored. Keep `wrangler.example.jsonc` and `.dev.vars.example` in sync and never commit real names, emails, GitHub IDs, domains, or Cloudflare IDs.
- **PWA assets:** Any icon or manifest file referenced by `public/manifest.webmanifest` or `index.html` must stay listed in `PUBLIC_PATHS` in `worker/auth.ts`.
