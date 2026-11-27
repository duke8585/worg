#!/bin/sh
# Guard for remote commands: `stg` needs an env.stg in wrangler.jsonc, otherwise wrangler silently falls back to the
# top level (production) bindings. Usage: sh scripts/require-env.sh <stg|prod>
set -eu
case "${1:-}" in
  stg) grep -q '"stg"[[:space:]]*:' wrangler.jsonc || { echo "wrangler.jsonc has no env.stg; see docs/DEPLOY.md" >&2; exit 1; } ;;
  prod) ;;
  *) echo "usage: $0 <stg|prod>" >&2; exit 1 ;;
esac
