#!/usr/bin/env bash
# Loaded by bot.sh after it establishes which Docker engine to use.
# shellcheck disable=SC2154
reset_menu(){
  local choice kind confirm volumes labels busy
  echo 'Milo · Reset saved data on this Docker engine'
  echo '1  Fresh start · erase both logins, AI settings, contacts, chats, notes, inbox, custom character and search preference'
  echo '2  AI only · forget URL, model, API key, cloud registration and queued requests'
  echo '3  WhatsApp only · forget login, WhatsApp contacts, memory, queue and their inbox notes'
  echo '4  Telegram only · forget token, pairing, Telegram contacts, memory, queue and their inbox notes'
  echo '0  Cancel'
  echo 'Model downloads and messages in the apps are kept. Other versions on this engine share botphone_state.'
  read -r -p 'Choose  ' choice || return 0
  case "$choice" in
    1) kind=all ;;
    2) kind=ai ;;
    3) kind=whatsapp ;;
    4) kind=telegram ;;
    *) echo 'Cancelled.'; return 0 ;;
  esac
  echo "Reset $kind · live replies will stop. This cannot be undone."
  read -r -p 'Type RESET to confirm  ' confirm || return 0
  if [[ $confirm != RESET ]]; then echo 'Cancelled.'; return 0; fi
  volumes=$("${engine[@]}" volume ls --format '{{.Name}}')
  if grep -Fxq botphone_state <<< "$volumes"; then
    labels=$("${engine[@]}" volume inspect -f '{{index .Labels "com.docker.compose.project"}}:{{index .Labels "com.docker.compose.volume"}}' botphone_state)
    [[ $labels == botphone:state ]] || { echo 'Cannot verify ownership of botphone_state. Reset stopped.' >&2; return 1; }
  fi
  busy=$("${engine[@]}" ps -q --filter label=com.docker.compose.project=botphone --filter label=com.docker.compose.service=console)
  [[ -z $busy ]] || { echo 'Close any other Milo console and retry.' >&2; return 1; }
  if [[ $kind == all ]]; then
    dc rm -s -f bot websearch
    if grep -Fxq botphone_state <<< "$volumes"; then
      "${engine[@]}" volume rm botphone_state
    fi
    volumes=$("${engine[@]}" volume ls --format '{{.Name}}')
    if grep -Fxq botphone_state <<< "$volumes"; then echo 'State volume still exists. Reset incomplete.' >&2; return 1; fi
    [[ ! -L persona && ! -L search && -f default-character.md ]] || { echo 'Check the local character and search folders.' >&2; return 1; }
    rm -f search/enabled persona/character.md
    install -m 644 default-character.md persona/character.md
    echo 'Verified botphone_state is absent. Default character restored. Search is off.'
  else
    dc stop bot
    if ! "${engine[@]}" image inspect milo-local:4.0 >/dev/null 2>&1; then build; fi
    dc run --rm --no-deps --pull never console "reset-$kind"
  fi
  echo 'Local reset complete. Run bash bot.sh to open setup.'
  if [[ $kind == all || $kind == whatsapp ]]; then echo 'Remove the old Milo device under WhatsApp → Linked devices.'; fi
  if [[ $kind == all || $kind == telegram ]]; then echo 'To invalidate a Telegram token, revoke it in @BotFather.'; fi
  if [[ $kind == all || $kind == ai ]]; then echo 'Provider keys and connected apps can be revoked separately with the provider.'; fi
}
