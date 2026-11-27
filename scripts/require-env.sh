#!/bin/sh
# Guard for remote commands: `stg` needs a real env.stg object in wrangler.jsonc, otherwise wrangler silently falls back
# to the top level (production) bindings. Parses the JSONC (comments ignored) with TypeScript's config parser.
# Usage: sh scripts/require-env.sh <stg|prod>
set -eu
case "${1:-}" in
  stg)
    node -e '
      const ts = require("typescript");
      const { config, error } = ts.parseConfigFileTextToJson("wrangler.jsonc", require("node:fs").readFileSync("wrangler.jsonc", "utf8"));
      const stg = config?.env?.stg;
      if (error || typeof stg !== "object" || stg === null || Array.isArray(stg)) { console.error("wrangler.jsonc has no env.stg; see docs/DEPLOY.md"); process.exit(1); }
    ' ;;
  prod) ;;
  *) echo "usage: $0 <stg|prod>" >&2; exit 1 ;;
esac
