#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Please install the LTS version from https://nodejs.org"
  read -n 1 -s -r -p "Press any key to close..."
  exit 1
fi
echo "[1/3] Installing dependencies (first run can take a minute)..."
npm install --no-audit --no-fund || exit 1
echo "[2/3] Preparing the local database..."
npx wrangler d1 execute crepe-shop-db --local --file=migrations/0001_init.sql -y
echo "[3/3] Starting the shop at http://localhost:8799  (Ctrl+C to stop)"
( sleep 6; open http://localhost:8799 ) &
npx wrangler dev --port 8799
