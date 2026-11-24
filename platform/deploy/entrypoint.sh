#!/bin/sh
# Starts a command as the unprivileged "node" user. A new persistent volume
# for DATA_DIR belongs to root, so the script gives it to "node" first, and
# then it stops being root before it runs the command.
set -eu
if [ "$(id -u)" = 0 ]; then
  data=${DATA_DIR:-/data}
  mkdir -p "$data"
  chown node:node "$data"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
