# Deploying your own worg

worg is one Cloudflare Worker with a D1 database and a KV namespace.

```mermaid
flowchart LR
  subgraph CF["Cloudflare account"]
    W["Worker 'worg'<br/>worker/index.ts + static assets (dist/)"]
    D1[("D1 'worg'<br/>migrations/*.sql")]
    KV[("KV 'worg-oauth'<br/>MCP grants + tokens")]
    S["Secrets<br/>SESSION_SECRET, *_CLIENT_ID/SECRET"]
  end
  W --- D1
  W --- KV
  W --- S
  IdP["GitHub / Google OAuth app"] <-->|"/auth/*/callback"| W
```

| Piece           | Binding                                  | Holds                                                                                                |
| --------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Worker + assets | `ASSETS`                                 | the SPA; `run_worker_first` sends every request through the login check                              |
| D1              | `DB`                                     | exercises, workouts, revisions, programs, sessions                                                   |
| KV              | `OAUTH_KV`                               | MCP OAuth clients, grants and tokens                                                                 |
| vars            | `LOGINS`, `MCP_RESOURCE`, `REPO_URL`     | the household allowlist, the public `/mcp` URL, optional source repo URL for the top-bar GitHub link |
| secrets         | `SESSION_SECRET`, `GITHUB_*`, `GOOGLE_*` | cookie signing, OAuth app credentials                                                                |

`wrangler.jsonc` is gitignored.
Copy `wrangler.example.jsonc` and fill in the `<...>` values.
The top level is production, and `env.stg` is an optional staging Worker on `workers.dev`.
Nothing in the repo names a real account, host or id.

## 1. Create resources

Do this once per environment.
Drop the `-stg` suffix for production.

```sh
npx wrangler login
npx wrangler d1 create worg-stg
npx wrangler kv namespace create worg-stg-oauth
```

Put the printed ids into `wrangler.jsonc`.
Also set these values there:

- `LOGINS`: the household, keyed by user name, with a Google email and/or a numeric GitHub user id for each person. Anyone not listed gets a 403. Look up your GitHub id with `gh api user --jq .id`.
- `MCP_RESOURCE`: the public URL of `/mcp`, for example `https://worg-stg.<your-subdomain>.workers.dev/mcp`. OAuth tokens are bound to it.
- `REPO_URL` (optional): URL of your source repository (for example `https://github.com/<your-org>/worg`), returned by `GET /api/me` to show the GitHub link in the top bar. Omit it to hide the icon.

```jsonc
"LOGINS": {
  "alice": { "google": "alice@example.com", "github": "1234567" },
  "bob":   { "google": "bob@example.com" }
}
```

## 2. Create a login provider

Create a GitHub OAuth app or GitHub App, a Google OAuth client, or both.

| Provider | Callback URL                          |
| -------- | ------------------------------------- |
| GitHub   | `https://<host>/auth/github/callback` |
| Google   | `https://<host>/auth/google/callback` |

A GitHub App can list several callback URLs, so one app can serve staging and production.

## 3. Set secrets

```sh
openssl rand -base64 32 | tr -d '\n' | npx wrangler secret put SESSION_SECRET -c wrangler.jsonc --env stg
npx wrangler secret put GITHUB_CLIENT_ID     -c wrangler.jsonc --env stg
npx wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.jsonc --env stg
# Google: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
```

Drop `--env stg` for production.

## 4. Migrate, deploy, seed

| Step                   | Staging                            | Production                          |
| ---------------------- | ---------------------------------- | ----------------------------------- |
| apply D1 migrations    | `npm run db:migrate:stg`           | `npm run db:migrate:remote`         |
| build + deploy         | `npm run deploy:stg`               | `npm run deploy`                    |
| seed an empty database | `npm run seed:remote -- stg alice` | `npm run seed:remote -- prod alice` |

`seed:remote` loads the exercise library and presets into an empty database (see [seeds.md](seeds.md)).
It runs the seed against a throwaway local D1 and uploads the rows as SQL, so the deployed Worker has no seed route.
It refuses a database that already has exercises or workouts.

The staging commands refuse to run without an `env.stg` in `wrangler.jsonc`.
Otherwise wrangler would silently fall back to the production bindings.

## 5. Connect Claude

Add `MCP_RESOURCE` as a custom connector in claude.ai, or run `claude mcp add --transport http worg <MCP_RESOURCE>` for Claude Code.
Claude registers itself, sends you through the worg login, and asks for consent once.
See [mcp.md](mcp.md) for details.

## Updating

```sh
git pull
npm run db:migrate:stg && npm run deploy:stg    # check staging
npm run db:migrate:remote && npm run deploy     # then production
```

Migrations are additive SQL files in `migrations/`.
Stored workout and program documents carry a schema version and are upcast on read (`shared/workout/upcast.ts`), so old rows never need rewriting.
