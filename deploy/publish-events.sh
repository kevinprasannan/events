#!/usr/bin/env bash
# Builds EventGaruda on this PC and puts it live on https://events.i5inex.com (server 87.76.169.4, aaPanel, Ubuntu 24.04).
# Run from the repository folder in Git Bash:   bash deploy/publish-events.sh
# Needs: the SSH key ~/.ssh/eventgaruda_server (its public half is in /root/.ssh/authorized_keys on the server), Node + .NET 10 SDK here.
# The server only has the ASP.NET 10 runtime: no source code, no build tools. Data, uploads and keys live in PostgreSQL and
# /var/lib/eventgaruda and are never touched by this script.
set -euo pipefail

HOST=root@87.76.169.4
KEY="$HOME/.ssh/eventgaruda_server"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"

echo "==> Building the website"
( cd "$REPO/client" && npm run build )

echo "==> Publishing the API for Linux"
( cd "$REPO/server/Marketplace4Travel.Api" && dotnet publish -c Release -r linux-x64 --self-contained false -o "$OUT/app" -nologo -v q )
( cd "$OUT/app" && tar czf ../app.tgz . )

echo "==> Uploading"
scp -q -i "$KEY" "$OUT/app.tgz" "$HOST:/root/eventgaruda-app.tgz"

echo "==> Installing and restarting"
ssh -i "$KEY" "$HOST" 'set -e
  rm -rf /opt/eventgaruda/app.new && mkdir -p /opt/eventgaruda/app.new
  tar xzf /root/eventgaruda-app.tgz -C /opt/eventgaruda/app.new && rm -f /root/eventgaruda-app.tgz
  rm -rf /opt/eventgaruda/app.old && mv /opt/eventgaruda/app /opt/eventgaruda/app.old && mv /opt/eventgaruda/app.new /opt/eventgaruda/app
  chown -R eventgaruda:eventgaruda /opt/eventgaruda
  systemctl restart eventgaruda
  for i in $(seq 1 40); do curl -fsS -m 3 http://127.0.0.1:5300/api/health >/dev/null 2>&1 && { echo "OK: EventGaruda is running."; exit 0; }; sleep 3; done
  echo "The app did not answer. Check: journalctl -u eventgaruda -n 100 --no-pager   (previous version kept in /opt/eventgaruda/app.old)"; exit 1'
rm -rf "$OUT"
