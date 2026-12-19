#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
state="$HOME/.local/share/botphone"
mkdir -p "$state"
# File locking works across container PID namespaces. The kernel drops it on exit.
exec 9>"$state/process.lock"
if ! flock -n 9; then
  echo 'Another BotPhone process is using this volume. Stop that copy first.' >&2
  exit 73
fi
exec node main.mjs "$@"
