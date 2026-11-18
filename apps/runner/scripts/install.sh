#!/usr/bin/env bash
set +x
set -eu
umask 077

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

main() {
  local origin=${1:-}
  local pairing_mode=${2:-}
  local digest=VEX_RUNNER_ARCHIVE_SHA256
  local runner_home="$HOME/.vex/runner"
  local release="$runner_home/$digest"
  local pairing_code

  [[ $origin =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ || $origin =~ ^http://(127\.0\.0\.1|localhost)(:[0-9]+)?$ ]] ||
    fail 'Pass the HTTPS address of Vex.'
  [[ $# -le 2 && ( -z $pairing_mode || $pairing_mode == --pair ) ]] ||
    fail 'Pass --pair to replace the existing pairing.'
  [[ $(uname -s) == Linux && $(uname -m) =~ ^(x86_64|aarch64)$ ]] ||
    fail 'Use a Linux computer with an x86-64 or arm64 processor.'
  (( EUID != 0 )) || fail 'Run this as the user who will run Vex, without sudo.'

  export PATH="$HOME/.bun/bin:$PATH"
  for program in bun node git curl tar sha256sum flock systemctl; do
    command -v "$program" >/dev/null || fail "Install $program, then run this command again."
  done

  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' ||
    fail 'Install Node.js 22 or later.'
  systemctl --user show-environment >/dev/null || fail 'Start a systemd user session and try again.'

  mkdir -p -- "$runner_home"
  exec 9>"$runner_home/install.lock"
  flock -n 9 || fail 'A Vex runner install is already in progress.'

  if [[ ! -d $release ]]; then
    staging=$(mktemp -d "$runner_home/.install.XXXXXXXX")
    trap 'rm -rf -- "$staging"' EXIT
    curl --proto '=https,http' -fsS --retry 2 -o "$staging/runner.tar.gz" \
      "$origin/runner/vex-runner.tar.gz"
    (cd "$staging" && printf '%s  runner.tar.gz\n' "$digest" | sha256sum --check --status) ||
      fail 'The runner download failed its integrity check. Run the install command again.'

    mkdir -- "$staging/release"
    tar -xzf "$staging/runner.tar.gz" -C "$staging/release"
    (cd "$staging/release" && bun --no-env-file install --frozen-lockfile --ignore-scripts)
    mv -- "$staging/release" "$release"
  fi

  if [[ $pairing_mode == --pair || ( ! -f $HOME/.vex/runner.json && ! -f $HOME/.kriyabot/runner.json ) ]]; then
    printf 'Paste the pairing code from Vex: ' >&2

    if ( : </dev/tty ) 2>/dev/null; then
      IFS= read -rs pairing_code </dev/tty || fail 'Could not read the pairing code.'
      printf '\n' >&2
    else
      IFS= read -r pairing_code || fail 'Download the script first and pass the pairing code on stdin, or run it in a terminal.'
    fi

    printf '%s\n' "$pairing_code" | bun --no-env-file "$release/main.js" pair --stdin --url "$origin"
  fi

  bun --no-env-file "$release/main.js" install --url "$origin"
}

main "$@"
