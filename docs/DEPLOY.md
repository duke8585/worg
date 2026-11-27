# Deploying worg

worg runs as one Cloudflare Worker with static assets, a D1 database (`DB`) and a KV namespace for MCP OAuth (`OAUTH_KV`). The top level of `wrangler.jsonc` is production, `env.stg` is staging on workers.dev. `wrangler.jsonc` is gitignored: copy `wrangler.example.jsonc` and fill in the ids.

## 1. Resources (once per environment)

```
npx wrangler d1 create worg-stg
npx wrangler kv namespace create worg-stg-oauth
```

Put the printed ids into `env.stg` of `wrangler.jsonc`, together with `LOGINS` (the household: per user a Google email and/or the numeric GitHub user id) and `MCP_RESOURCE` (the public URL of `/mcp`). For production use `worg` / `worg-oauth` at the top level.

## 2. Login provider

Logins go through Google and/or GitHub OAuth. The callback URLs are `https://<host>/auth/github/callback` and `https://<host>/auth/google/callback`. A GitHub App can list several callback URLs, so one app can serve staging and production with the same client id and secret.

## 3. Secrets (per environment)

```
openssl rand -base64 32 | tr -d '\n' | npx wrangler secret put SESSION_SECRET -c wrangler.jsonc --env stg
npx wrangler secret put GITHUB_CLIENT_ID -c wrangler.jsonc --env stg
npx wrangler secret put GITHUB_CLIENT_SECRET -c wrangler.jsonc --env stg
```

Google works the same with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Drop `--env stg` for production.

## 4. Migrate, deploy, seed

```
npm run db:migrate:stg
npm run deploy:stg
npm run seed:remote -- stg <user>
```

`seed:remote` loads the exercise-blocks library and presets into an empty database. It builds the rows by running the seed on a throwaway local D1 and uploads them as SQL, so the deployed Worker has no seed route. It refuses a database that already has exercises or workouts. Production: `npm run db:migrate:remote`, `npm run deploy`, `npm run seed:remote -- prod <user>`. The staging commands refuse to run without an `env.stg` in `wrangler.jsonc`, because wrangler would otherwise fall back to the production bindings.

## 5. MCP

In claude.ai, add a custom connector with the URL from `MCP_RESOURCE` (for staging `https://worg-stg.<your-subdomain>.workers.dev/mcp`). Claude registers itself, sends you through the worg login and asks for consent once.
