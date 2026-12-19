#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
case ${1:-menu} in
  help|-h|--help)
    echo 'bash bot.sh [menu | app | reset | away [2h] | back | inbox | clear-inbox CLEAR | start | stop | status | logs | search-on | search-off | build | remove]'
    echo 'Start with bash bot.sh to choose AI, link WhatsApp or Telegram and preview.'
    exit ;;
  menu|app|reset|away|back|inbox|clear-inbox|start|stop|status|logs|search-on|search-off|build|remove) ;;
  *) echo 'Try bash bot.sh help' >&2; exit 2 ;;
esac
action=${1:-menu}
mkdir -p persona; chmod 755 persona
if [[ ! -f persona/character.md ]]; then install -m 644 default-character.md persona/character.md; fi
if ! command -v docker >/dev/null; then
  echo 'Install Docker Engine and Docker Compose. On Arch see README.md.' >&2
  exit 1
fi
engine=(docker)
if ! docker info >/dev/null 2>&1; then
  echo 'Cannot access the Docker daemon. Use a running local Docker Engine.'
  if [[ -t 0 ]] && command -v sudo >/dev/null; then
    read -r -p 'Run the Docker commands through sudo? [y/N] ' answer
    [[ $answer == y || $answer == Y ]] || exit 1
    engine=(sudo docker)
    "${engine[@]}" info >/dev/null
  else exit 1
  fi
fi
"${engine[@]}" compose version >/dev/null || { echo 'Install docker-compose first.' >&2; exit 1; }
dc(){ "${engine[@]}" compose -p botphone -f compose.yaml --profile '*' "$@"; }
running(){ [[ -n "$(dc ps --status running -q "$1")" ]]; }
build(){ dc build bot; }
# shellcheck source=reset.sh
source ./reset.sh
case "$action" in
  reset) reset_menu; exit ;;
  away|back|inbox|clear-inbox)
    if ! "${engine[@]}" image inspect milo-local:4.0 >/dev/null 2>&1; then build; fi
    dc run --rm -T --no-deps --pull never --entrypoint node console inbox.mjs "$@"
    exit ;;
  build) build; exit ;;
  search-on)
    echo 'Starting SearXNG. Search engines receive explicit search queries. Keep private details out.'
    dc up -d --wait --wait-timeout 100 websearch
    touch search/enabled
    echo 'Search enabled. Send @Milo search your question in an approved DM.'
    exit ;;
  search-off)
    rm -f search/enabled
    dc stop websearch
    echo 'Search disabled.'
    exit ;;
  stop) dc stop bot ollama websearch; echo 'Stopped. Your settings and link are saved.'; exit ;;
  status) dc ps -a; exit ;;
  logs) dc logs --tail=40 bot; exit ;;
esac
[[ -t 0 && -t 1 ]] || { echo 'Open an interactive terminal for setup.' >&2; exit 1; }
if [[ -n $(dc ps -q bot) ]]; then
  if [[ $action == start ]]; then dc ps bot; exit; fi
  read -r -p 'Pause the background bot to open the console? [y/N] ' pause
  [[ $pause == y || $pause == Y ]] || exit 0
  dc stop bot
fi
if ! "${engine[@]}" image inspect milo-local:4.0 >/dev/null 2>&1; then build; fi
# A stopped bundled model must be up before reconnecting to its saved URL.
if [[ $action != remove && -n $(dc ps -a -q ollama) ]] && ! running ollama; then
  dc up -d --wait --wait-timeout 90 ollama
fi
if [[ $action != remove && -f search/enabled ]] && ! running websearch; then
  dc up -d --wait --wait-timeout 100 websearch || echo 'Search unavailable. Regular chat can still run.'
fi
while true; do
  result=0
  dc run --rm --no-deps --pull never console "$action" || result=$?
  case "$result" in
    0) exit ;;
    42)
      echo 'Starting the background bot. Waiting for your chat service…'
      if dc up --no-deps --no-build --pull never -d --wait --wait-timeout 100 bot; then
        echo 'LIVE · You can close this terminal. Stop with bash bot.sh stop.'
      else
        dc logs --tail=6 bot || true
        dc stop bot || true
        echo 'Startup failed. Check bash bot.sh status before retrying.' >&2
        exit 1
      fi
      exit ;;
    43)
      echo 'Starting Docker Ollama on 127.0.0.1:11435. This uses CPU by default.'
      dc up -d --wait --wait-timeout 90 ollama
      dc exec -T ollama ollama show qwen3:4b >/dev/null 2>&1 || dc exec -T ollama ollama pull qwen3:4b
      action=bundled ;;
    45) reset_menu; exit ;;
    44)
      rm -f search/enabled
      dc down --volumes
      "${engine[@]}" image rm milo-local:4.0 >/dev/null 2>&1 || echo 'The local bot image was retained.'
      echo 'Removed Milo Docker containers and volumes. Check WhatsApp → Linked devices.'
      exit ;;
    *) exit "$result" ;;
  esac
done
