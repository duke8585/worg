# worg

A household workout organizer on Cloudflare Workers: a shared exercise library, workouts made of typed blocks, a phone runner, and an MCP server so Claude can author workouts. Design: `docs/design/decisions.md`, `docs/design/rationale.md`, `docs/design/module-map.md`.

## Local development

The dev server runs on **http://localhost:8789** (`vite.config.ts`, strict port). Everything is local: D1 and KV live under `.wrangler/`, nothing touches a Cloudflare account.

1. Install: `npm install` (Node 22).
2. Run: `npm run dev`. `predev` copies `wrangler.example.jsonc` to `wrangler.jsonc` and `.dev.vars.example` to `.dev.vars` when they are missing, then applies the D1 migrations locally.
3. Seed (in a second terminal, with the dev server running): `npm run seed`. It logs in through the dev login and calls `POST /api/dev/seed`, which imports the exercise-blocks library (141 exercises) and its 8 presets as published workouts, plus one program per A/B pair (Lower + Core, Upper, Mobility, HIIT). Safe to rerun: existing exercises and workouts are left alone. `npm run seed -- bob` seeds as another LOGINS user.
4. Log in: open http://localhost:8789, which redirects to `/login`; with `DEV_LOGIN=true` (the `.dev.vars` default) the page shows "Dev: log in as alice" / "bob" buttons. The dev login and the seed route only work on a localhost host.

Then: Workouts -> pick one -> Start workout -> Start. The runner keeps the screen on (Wake Lock where supported) and signals in sound, vibration and a pulse: 3-2-1, a long beep when a clock runs out, a double beep to switch sides; at the end, "Mark done" stores a session (optional comment).
Or: Programs -> Start under a program runs your next workout of that rotation; marking it done moves you to the following one. Each person keeps their own place, and a run started from the workout list counts when it was your next slot in exactly one program (a removable chip on the finish screen says so).
A program can also be a plan: weeks as headings ("Repeat as weeks"), a note per workout, and per-slot changes to a workout's numbers (written by Claude through MCP), applied when you start that slot from the program. The seed adds a "3-week plan" that shows all of it, including one change that no longer applies. The in-app help (?) explains plans in plain words.

Checks: `npm test`, `npm run typecheck`, `npm run build`, `npm run lint`.

The seed data in `worker/seedData.ts` is generated from a sibling exercise-blocks checkout: `node --experimental-strip-types scripts/vendor-eb-seed.mjs [path]`.

Phone-sized screenshots of the prototype are in `docs/screenshots/`.
