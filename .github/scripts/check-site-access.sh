#!/usr/bin/env bash
set -euo pipefail

mode="${VEX_EXPECTED_SITE_MODE:-}"
case "$mode" in
  waitlist) expected='https://tryvex.cc/#waitlist' ;;
  checkout) expected='https://app.tryvex.cc/welcome' ;;
  *)
    echo '::error::Set the production VEX_EXPECTED_SITE_MODE to waitlist or checkout.' >&2
    exit 1
    ;;
esac

if [[ "$#" == 1 && "${1:-}" == --config-only ]]; then
  exit 0
fi

if [[ "$#" != 0 ]]; then
  echo 'Usage: check-site-access.sh [--config-only]' >&2
  exit 1
fi

reply="$(curl --disable --proto '=https' -fsS --no-location -o /dev/null --max-time 15 \
  --write-out '%{http_code}\n%{redirect_url}' https://tryvex.cc/welcome)"
status="${reply%%$'\n'*}"
redirect="${reply#*$'\n'}"

if [[ "$status" != 302 || "$redirect" != "$expected" ]]; then
  printf '::error::Public /welcome did not return the intended %s redirect.\n' "$mode" >&2
  exit 1
fi
