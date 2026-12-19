#!/bin/sh
set -eu
umask 077
secret="$(head -c 32 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9')"
test -n "$secret"
sed "s/MILO_RUNTIME_SECRET/$secret/g" /milo-settings.yml > /etc/searxng/settings.yml
unset secret
exec /usr/local/searxng/entrypoint.sh
