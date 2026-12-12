#!/usr/bin/env bash
# Builds the latest code and (re)starts Marketplace4Travel on the Ubuntu server.
# Run from the repository folder on the server:   bash deploy/update.sh
# Needs: .NET 10 SDK, Node.js 20+, git. Uploads, private files and keys live in /var/lib/marketplace4travel (not touched).
set -euo pipefail

APP_DIR=/var/www/marketplace4travel
DATA_DIR=/var/lib/marketplace4travel
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Getting the latest code"
cd "$REPO_DIR"
git pull --ff-only

echo "==> Building the website"
cd "$REPO_DIR/client"
npm ci
npm run build            # output goes into server/Marketplace4Travel.Api/wwwroot

echo "==> Publishing the API"
cd "$REPO_DIR/server/Marketplace4Travel.Api"
rm -rf /tmp/m4t-publish
dotnet publish -c Release -o /tmp/m4t-publish

echo "==> Installing to $APP_DIR"
sudo mkdir -p "$APP_DIR" "$DATA_DIR/uploads" "$DATA_DIR/private-files" "$DATA_DIR/keys"
sudo rsync -a --delete /tmp/m4t-publish/ "$APP_DIR/"
sudo chown -R www-data:www-data "$APP_DIR" "$DATA_DIR"
sudo chmod 750 "$DATA_DIR/private-files" "$DATA_DIR/keys"

echo "==> Restarting the service"
sudo systemctl restart marketplace4travel
sleep 3
if curl -fsS http://127.0.0.1:5000/api/health >/dev/null; then
  echo "OK: Marketplace4Travel is running."
else
  echo "The app did not answer. Check: sudo journalctl -u marketplace4travel -n 100 --no-pager"
  exit 1
fi
