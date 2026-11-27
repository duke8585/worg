#!/bin/sh
# Seed a remote D1 (an empty staging or production database) with the EB library and presets.
# Usage: sh scripts/seed-remote.sh <stg|prod> <user>   e.g. sh scripts/seed-remote.sh stg max
# user: the LOGINS key recorded as author. Refuses a database that already has exercises or workouts.
set -eu
TARGET="$1"; WHO="$2"
sh scripts/require-env.sh "$TARGET"
# CLOUDFLARE_ENV would override the target; the target is given explicitly instead.
unset CLOUDFLARE_ENV
case "$TARGET" in stg) set -- --env stg ;; prod) set -- ;; esac
wr() { npx wrangler d1 execute DB --remote -c wrangler.jsonc "$@"; }
counts=$(wr "$@" --json --command "SELECT (SELECT COUNT(*) FROM exercises) AS e, (SELECT COUNT(*) FROM workouts) AS w" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s)[0].results[0];console.log(`${r.e} ${r.w}`)})')
if [ "$counts" != "0 0" ]; then echo "refusing: the $TARGET database is not empty (exercises, workouts: $counts)" >&2; exit 1; fi
sql="$(mktemp -d)/seed.sql"
trap '/bin/rm -f "$sql"' EXIT
node scripts/seed-sql.mjs "$WHO" > "$sql"
echo "$(grep -c '^INSERT\|^UPDATE' "$sql") statements"
wr "$@" --file "$sql" -y
