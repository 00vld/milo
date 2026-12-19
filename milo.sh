#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077

case ${1:-menu} in
  -h|--help|help)
    echo 'bash milo.sh [menu | app | start | away 2h | back | inbox | reset | remove | test]'
    echo 'bash milo.sh docker [menu | app | start | stop | status | logs | build | search-on | search-off | reset | remove]'
    exit ;;
  docker) shift; exec bash bot.sh "$@" ;;
  menu|app|start|away|back|inbox|clear-inbox|reset|remove|test) ;;
  *) echo 'Unknown command. Try bash milo.sh help.' >&2; exit 2 ;;
esac

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)'; then
  echo 'Install Node.js 22+ and npm, or use bash milo.sh docker.' >&2
  exit 1
fi
export MILO_NATIVE=1
mkdir -p persona; chmod 755 persona
if [[ ! -f persona/character.md ]]; then install -m 644 default-character.md persona/character.md; fi
stamp=app/node_modules/.milo-lock
if [[ ! -f $stamp ]] || ! cmp -s app/package-lock.json "$stamp"; then
  echo 'Installing the locked messaging dependencies locally…'
  (cd app && npm ci --omit=optional --ignore-scripts --no-audit --no-fund)
  cp app/package-lock.json "$stamp"
fi
case ${1:-menu} in
  test) cd app; unset MILO_NATIVE; exec node --test ;;
  inbox|away|back|clear-inbox) exec node app/inbox.mjs "$@" ;;
  reset) exec node app/native.mjs reset ;;
esac
result=0
node app/native.mjs "${1:-menu}" || result=$?
case $result in
  45) exec node app/native.mjs reset ;;
  44) exec node app/native.mjs erase ;;
  *) exit "$result" ;;
esac
