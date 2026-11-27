#!/bin/sh
# Seed a remote D1 (an empty staging or production database) with the EB library and presets.
# Usage: sh scripts/seed-remote.sh <env> <user>   e.g. sh scripts/seed-remote.sh stg max
# env: a wrangler env name ("" for the top level = production). user: the LOGINS key recorded as author.
# Refuses a database that already has workouts: the SQL inserts preset ids as they are.
set -eu
ENV="$1"; WHO="$2"
ENVFLAG=""; [ -n "$ENV" ] && ENVFLAG="--env $ENV"
n=$(npx wrangler d1 execute DB --remote -c wrangler.jsonc $ENVFLAG --json --command "SELECT COUNT(*) AS n FROM workouts" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].results[0].n))')
if [ "$n" != "0" ]; then echo "refusing: the database already has $n workouts" >&2; exit 1; fi
sql="$(mktemp -d)/seed.sql"
trap '/bin/rm -f "$sql"' EXIT
node scripts/seed-sql.mjs "$WHO" > "$sql"
echo "$(grep -c '^INSERT\|^UPDATE' "$sql") statements"
npx wrangler d1 execute DB --remote -c wrangler.jsonc $ENVFLAG --file "$sql" -y
