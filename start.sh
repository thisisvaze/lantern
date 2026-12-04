#!/bin/bash
# Start the dashboard. Usage: ./start.sh [data-folder]
# Without an argument the data folder comes from LANTERN_DATA_DIR, lantern.local.json, or ~/Lantern.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if [ -n "$1" ]; then
  export LANTERN_DATA_DIR="$(cd "$1" && pwd)"
fi

if [ ! -d node_modules ]; then
  npm install
fi

python3 -m engine where >/dev/null
exec npx vite
