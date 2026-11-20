#!/usr/bin/env bash
set +x
set -eu
umask 077

# darwin or linux, set once in main before anything reads it.
platform=''
# The mkdir lock, when flock is missing; the EXIT trap removes it.
lock_dir=''

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [[ -n ${staging:-} ]]; then rm -rf -- "$staging"; fi
  if [[ -n $lock_dir ]]; then rm -rf -- "$lock_dir"; fi
}

# Linux has GNU coreutils; macOS ships the Perl shasum instead, which has no --status.
verify_archive() {
  local staging=$1
  local digest=$2
  local actual

  if [[ $platform == darwin ]]; then
    actual=$(cd "$staging" && shasum -a 256 runner.tar.gz) || return 1
    [[ ${actual%% *} == "$digest" ]]
    return
  fi

  (cd "$staging" && printf '%s  runner.tar.gz\n' "$digest" | sha256sum --check --status)
}

# flock is absent on macOS. mkdir also serializes installs across both platforms.
acquire_lock() {
  local dir="$1/install.lock.d"

  if [[ $platform == linux ]] && command -v flock >/dev/null; then
    exec 9>"$1/install.lock"
    flock -n 9
    return
  fi

  mkdir -- "$dir" 2>/dev/null || return 1
  lock_dir=$dir
  printf '%s\n' "$$" >"$dir/installer.pid"
}

main() {
  local origin=https://app.tryvex.cc
  local repair=false
  local manual=false
  local mode=''
  local foreground=false
  local uninstall=false
  local service_available=true
  local digest='VEX_RUNNER_ARCHIVE_SHA256'
  local runner_home="$HOME/.vex/runner"
  local release="$runner_home/$digest"
  local pairing_code
  local arg uid

  if [[ ${1:-} == https://* || ${1:-} == http://* ]]; then
    origin=$1
    shift
  fi
  for arg in "$@"; do
    case "$arg" in
      --browser|--headless)
        [[ -z $mode || $mode == "$arg" ]] || fail 'Choose --browser or --headless.'
        mode=$arg
        ;;
      --pair) manual=true ;;
      --repair) repair=true ;;
      --foreground) foreground=true ;;
      --uninstall) uninstall=true ;;
      --help|-h)
        printf '%s\n' 'Usage: install.sh [Vex origin] [--browser|--headless] [--repair] [--foreground]' \
          'Use --pair to enter a legacy pairing token.' \
          'Use --uninstall to stop the login service and clear its local pairing.'
        return
        ;;
      *) fail "Unknown option: $arg (see --help)." ;;
    esac
  done

  [[ $manual != true || ( -z $mode && $repair != true ) ]] ||
    fail 'Choose legacy --pair or device pairing options.'
  if [[ $uninstall == true && ( $manual == true || $repair == true || -n $mode || $foreground == true ) ]]; then
    fail 'Use --uninstall on its own.'
  fi
  [[ $origin =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ || $origin =~ ^http://(127\.0\.0\.1|localhost)(:[0-9]+)?$ ]] ||
    fail 'Pass the HTTPS address of Vex.'
  case "$(uname -s)" in
    Darwin) platform=darwin ;;
    Linux) platform=linux ;;
    *) fail 'Use a Linux or macOS computer.' ;;
  esac
  [[ $(uname -m) =~ ^(x86_64|arm64|aarch64)$ ]] || fail 'Use an x86-64 or arm64 processor.'
  (( EUID != 0 )) || fail 'Run this as the user who will run Vex, without sudo.'

  export PATH="$HOME/.bun/bin:$PATH"
  local programs='bun node git curl tar'
  if [[ $platform == darwin ]]; then
    programs="$programs shasum"
  else
    programs="$programs sha256sum"
  fi
  for program in $programs; do
    command -v "$program" >/dev/null || fail "Install $program, then run this command again."
  done

  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' ||
    fail 'Install Node.js 22 or later.'
  uid=$(id -u)
  if [[ $platform == darwin ]]; then
    launchctl print "gui/$uid" >/dev/null 2>&1 || service_available=false
  else
    systemctl --user show-environment >/dev/null 2>&1 || service_available=false
  fi

  mkdir -p -- "$runner_home"
  trap cleanup EXIT
  acquire_lock "$runner_home" ||
    fail 'A Vex runner install is already in progress. If one was interrupted, check ~/.vex/runner/install.lock.d.'
  staging=$(mktemp -d "$runner_home/.install.XXXXXXXX")

  if [[ ! -d $release ]]; then
    curl --proto '=https,http' -fsS --retry 2 -o "$staging/runner.tar.gz" \
      "$origin/runner/vex-runner.tar.gz"
    verify_archive "$staging" "$digest" ||
      fail 'The runner download failed its integrity check. Run the install command again.'

    mkdir -- "$staging/release"
    tar -xzf "$staging/runner.tar.gz" -C "$staging/release"
    (cd "$staging/release" && bun --no-env-file install --frozen-lockfile --ignore-scripts)
    if [[ $uninstall == true ]]; then
      release="$staging/release"
    else
      mv -- "$staging/release" "$release"
    fi
  fi

  if [[ $uninstall == true ]]; then
    VEX_RUNNER_INSTALLER_PID=$$ bun --no-env-file "$release/main.js" uninstall
    return
  fi

  local config="$HOME/.vex/runner.json"
  local active_unit=''
  local unit state
  if [[ $service_available == true ]]; then
    if [[ $platform == darwin ]]; then
      for unit in dev.vex.runner dev.kriya.runner; do
        if launchctl print "gui/$uid/$unit" >/dev/null 2>&1; then
          active_unit=$unit
          break
        fi
      done
    else
      for unit in vex-runner.service kriya-runner.service; do
        state=$(systemctl --user show --property=ActiveState --value "$unit" 2>/dev/null || true)
        case "$state" in
          active|activating)
            active_unit=$unit
            break
            ;;
        esac
      done
    fi
  fi
  if [[ $foreground == true && -n $active_unit ]]; then
    fail 'A Vex runner service is active. Stop it before starting a second runner in this terminal.'
  fi
  if [[ -f $config ]]; then cp -- "$config" "$staging/previous-pairing"; fi

  if [[ $manual == true ]]; then
    printf 'Paste the pairing code from Vex: ' >&2

    if ( : </dev/tty ) 2>/dev/null; then
      IFS= read -rs pairing_code </dev/tty || fail 'Could not read the pairing code.'
      printf '\n' >&2
    else
      IFS= read -r pairing_code || fail 'Download the script first and pass the pairing code on stdin, or run it in a terminal.'
    fi

    printf '%s\n' "$pairing_code" | bun --no-env-file "$release/main.js" pair --stdin --url "$origin"
  elif [[ $repair == true || ( ! -f $config && ! -f $HOME/.kriyabot/runner.json ) ]]; then
    if [[ -n $mode ]]; then
      bun --no-env-file "$release/main.js" pair --device "$mode" --url "$origin"
    else
      bun --no-env-file "$release/main.js" pair --device --url "$origin"
    fi
  fi

  if [[ $foreground == true || $service_available != true ]]; then
    cleanup
    trap - EXIT
    exec 9>&-
    printf '%s\n' 'Starting Vex Runner in this terminal. Press Ctrl+C to stop.'
    exec bun --no-env-file "$release/main.js" start --url "$origin"
  fi

  if ! VEX_RUNNER_INSTALLER_PID=$$ bun --no-env-file "$release/main.js" install --url "$origin"; then
    local restored=false
    if [[ -f $staging/previous-pairing ]] && ! cmp -s "$staging/previous-pairing" "$config"; then
      mv -- "$staging/previous-pairing" "$config"
      restored=true
    elif [[ ! -f $staging/previous-pairing && -f $config ]]; then
      rm -f -- "$config"
      restored=true
    fi
    if [[ $restored == true && -n $active_unit ]]; then
      if [[ $platform == darwin ]]; then
        launchctl kickstart -k "gui/$uid/$active_unit" || true
      else
        systemctl --user restart "$active_unit" || true
      fi
    fi
    fail 'The runner install failed.'
  fi
}

main "$@"
