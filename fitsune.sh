#!/bin/sh
# Starts Fitsune on Linux and macOS. A finished package brings its own Node in the folder "node".
cd "$(dirname "$0")" || exit 1
[ -x node/node ] && PATH="$PWD/node:$PATH"
if ! command -v node >/dev/null; then
  echo 'Node.js fehlt. Installiere Version 24 von https://nodejs.org und starte noch einmal.'
  echo 'Node.js is missing. Install version 24 from https://nodejs.org and start again.'
  exit 1
fi
if ! node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 24 || (a == 24 && b >= 2) ? 0 : 1)'; then
  echo "Fitsune braucht Node.js 24.2 oder neuer, hier ist $(node --version). Neueres gibt es auf https://nodejs.org"
  echo "Fitsune needs Node.js 24.2 or newer, this is $(node --version). Get it from https://nodejs.org"
  exit 1
fi
if [ "$(id -u)" = 0 ]; then
  echo 'Bitte nicht als root starten: Die Datenbank weigert sich dann. / Do not run this as root: the database refuses to.'
  exit 1
fi
[ -d node_modules ] || npm ci --omit=dev || exit 1
exec node tools/start.ts
