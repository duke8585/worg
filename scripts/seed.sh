#!/bin/sh
# Seed the local dev server (`npm run dev` must be running) with the EB library and presets (worker/seed.ts).
# Logs in through the dev login (DEV_LOGIN=true in .dev.vars) and calls POST /api/dev/seed. Idempotent.
# Usage: npm run seed [-- <user>]   (user: a LOGINS key, default alice)
set -eu
BASE="${WORG_URL:-http://localhost:8789}"
WHO="${1:-alice}"
jar=$(mktemp)
trap '/bin/rm -f "$jar"' EXIT
curl -fsS -c "$jar" -o /dev/null -d "user=$WHO" -d "next=/" "$BASE/auth/dev"
curl -fsS -b "$jar" -X POST "$BASE/api/dev/seed"
echo
