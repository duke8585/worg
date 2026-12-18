# worg

A workout organizer for a small household, running on one Cloudflare Worker.
You build workouts from typed blocks, run them on your phone with a timer that beeps, and follow programs that remember where each person stands.
Claude can read and write all of it through a built-in MCP server.

![Worg walkthrough showing the three-week program, exercise library and a timed cardio workout](docs/walkthrough.gif)

[Download the 66-second walkthrough](docs/walkthrough.mp4) (silent MP4, 3.4 MB).

<p>
  <img src="docs/screenshots/programs.png" width="200" alt="Programs: the next workout per program, with a Start button">
  <img src="docs/screenshots/workout.png" width="200" alt="A workout with its blocks and exercises">
  <img src="docs/screenshots/runner-dark.png" width="200" alt="The runner mid-exercise in dark mode">
  <img src="docs/screenshots/inspector.png" width="200" alt="A program slot's change shown as a JSON diff">
</p>

## What it does

| You want to | worg gives you |
|---|---|
| keep a shared exercise library | 141 seeded exercises with muscle groups, equipment, left/right handling and a YouTube Shorts demo button |
| describe a workout | blocks of five kinds: `free`, `timed`, `emom`, `amrap`, `sets` (straight, superset, pyramid, drop) |
| train without looking at the screen | a runner with 3-2-1 beeps, a double beep to switch sides, vibration and a wake lock |
| follow a plan | programs: a rotation (A, B, A, B, ...) or a once-through plan with weeks, notes and per-slot tweaks |
| let Claude do the typing | an MCP server at `/mcp`: "make me a 20 min upper body EMOM" becomes a draft workout |

Everyone in the household sees the same library and workouts, and each person keeps their own place in a program.

## How it fits together

```mermaid
flowchart LR
  Phone["PWA on a phone<br/>(React, IndexedDB, offline outbox)"] -->|/api| W
  Claude["Claude<br/>(claude.ai connector, Claude Code)"] -->|"/mcp + OAuth"| W
  W["Cloudflare Worker<br/>Hono + static assets"] --> D1[("D1<br/>exercises, workouts,<br/>programs, sessions")]
  W --> KV[("KV<br/>MCP OAuth grants")]
  W -->|login| IdP["Google / GitHub OAuth<br/>(allowlist: LOGINS)"]
```

The SPA and the MCP tools share one domain layer (`shared/`), so a workout built by hand and one built by Claude go through the same validation and the same edit operations.

## Run it locally (2 minutes, no Cloudflare account)

```sh
npm install          # Node 22
npm run dev          # http://localhost:8789, local D1 + KV under .wrangler/
npm run seed         # second terminal: 141 exercises, 9 workouts, 5 programs
```

Open http://localhost:8789 and click "Dev: log in as alice".
Then go to Programs, pick one and press Start.

Checks: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.

## Deploy your own

- a Cloudflare account (free plan)
- a login provider: a GitHub App or a Google OAuth client (both free)
- point Claude Code at [`docs/DEPLOY.md`](docs/DEPLOY.md) and it does the rest; you only click through `wrangler login` and create the OAuth app

## Docs

| Doc | Read it for |
|---|---|
| [`docs/how-it-works.md`](docs/how-it-works.md) | the domain: exercises, block kinds, workouts, programs, the runner, with sample JSON |
| [`docs/mcp.md`](docs/mcp.md) | what the MCP server is, how to connect Claude, every tool, worked examples |
| [`docs/seeds.md`](docs/seeds.md) | where the exercise library came from: YouTube videos distilled by Claude |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | deploying your own copy to Cloudflare (staging + production) |
| [`docs/design/`](docs/design) | design decisions, rationale and the module map |

## Stack

Cloudflare Workers, D1, KV, Hono, React 19, Vite, Zod, `agents` + `@modelcontextprotocol/server` for MCP, `@cloudflare/workers-oauth-provider` for MCP auth, Vitest with Miniflare for Worker tests, Biome for lint.

## License

[MIT](LICENSE)
