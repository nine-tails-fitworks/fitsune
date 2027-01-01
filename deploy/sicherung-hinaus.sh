#!/bin/sh
# Takes the sealed backups off this server, once a day from cron. To another machine with rsync, or with rclone:
#   30 5 * * * /path/to/Fitsune/deploy/sicherung-hinaus.sh ssh://user@host:23/./fitsune
#   30 5 * * * /path/to/Fitsune/deploy/sicherung-hinaus.sh speicher:fitsune
# Needs BACKUP_PUBLIC_KEY in .env. For two compose files COMPOSE_FILE in .env or COMPOSE="podman compose -f ... -f ...".
# Without containers say where they are: FROM=/var/lib/fitsune/versiegelt
set -eu
cd "$(dirname "$0")/.."
target=${1:?Wohin? ssh://name@rechner:port/pfad oder speicher:pfad von rclone}
from=${FROM:-versiegelt}

if [ -z "${FROM:-}" ]; then
  umask 077
  mkdir -p "$from"
  # Fails when the service is not running: an empty answer is no archive. A .tmp is one that is being written.
  ${COMPOSE:-docker compose} exec -T backup tar -C /versiegelt --exclude '*.tmp' -cf - . | tar -xf - -C "$from"
  # What the service has deleted after four weeks goes here as well.
  find "$from" -name 'fitsune-*.sicherung.versiegelt' -mtime +28 -delete
fi
if [ -z "$(find "$from" -name 'fitsune-*.sicherung.versiegelt' -mtime -2)" ]; then
  echo 'Seit zwei Tagen gibt es keine neue versiegelte Sicherung. Ist BACKUP_PUBLIC_KEY gesetzt?' >&2
  exit 1
fi

case $target in
  ssh://*) ;;
  *)
    rclone copy --exclude '*.tmp' "$from" "$target"
    # Only ours, whatever else is in there.
    exec rclone delete --min-age 28d --include 'fitsune-*.sicherung.versiegelt' "$target"
    ;;
esac
rest=${target#ssh://}
address=${rest%%/*}
path=${rest#*/}
port=22
case $address in *:*) port=${address##*:} address=${address%:*} ;; esac
# At most five deletions a day, so that a broken server does not empty the target.
rsync -a --delete --max-delete=5 --exclude '*.tmp' -e "ssh -p $port -o BatchMode=yes" "$from/" "$address:$path/"
