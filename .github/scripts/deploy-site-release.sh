#!/usr/bin/env bash
set -euo pipefail

scripts="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
bash "$scripts/check-site-access.sh" --config-only

cd "$scripts/../../apps/site"
export WRANGLER_SEND_METRICS=false
exec bunx --no-install wrangler deploy .wrangler/release/index.js --config wrangler.toml \
  --no-bundle --keep-vars --var "VEX_SITE_MODE:$VEX_EXPECTED_SITE_MODE" "$@"
