#!/usr/bin/env bash
# One-time setup of EventGaruda on the shared aaPanel server (87.76.169.4). Only adds new things.
set -euo pipefail

# 1. A system user and folders
id eventgaruda >/dev/null 2>&1 || useradd --system --home /opt/eventgaruda --shell /usr/sbin/nologin eventgaruda
mkdir -p /opt/eventgaruda/app /var/lib/eventgaruda/uploads /var/lib/eventgaruda/private-files /var/lib/eventgaruda/keys /var/www/eventgaruda-acme
chown -R eventgaruda:eventgaruda /opt/eventgaruda /var/lib/eventgaruda
chmod 750 /var/lib/eventgaruda/private-files /var/lib/eventgaruda/keys

# 2. Database (PostgreSQL 16 already running on 127.0.0.1:5432)
if [ ! -f /etc/eventgaruda.env ]; then
  DBPASS=$(openssl rand -hex 24)
  JWT=$(openssl rand -hex 48)
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -c "CREATE ROLE eventgaruda LOGIN PASSWORD '$DBPASS';"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE eventgaruda OWNER eventgaruda ENCODING 'UTF8' TEMPLATE template0;"
  umask 077
  cat > /etc/eventgaruda.env <<ENV
ASPNETCORE_ENVIRONMENT=Production
ASPNETCORE_URLS=http://127.0.0.1:5300
DOTNET_NOLOGO=1
Database__Provider=Postgres
ConnectionStrings__Default=Host=127.0.0.1;Port=5432;Database=eventgaruda;Username=eventgaruda;Password=$DBPASS
Jwt__Key=$JWT
Seed__AdminPassword=Admin@1234
Seed__DemoData=true
SampleData__Auto=true
App__BaseUrl=https://events.i5inex.com
Cors__Origins__0=https://events.i5inex.com
Brand__Domain=events.i5inex.com
Uploads__Path=/var/lib/eventgaruda/uploads
PrivateFiles__Path=/var/lib/eventgaruda/private-files
DataProtection__KeysPath=/var/lib/eventgaruda/keys
Payments__Provider=Simulated
Payments__AllowSimulatedOutsideDevelopment=true
PriceCompare__Provider=Simulated
Registration__VerifyEmail=false
ENV
  chmod 600 /etc/eventgaruda.env
fi

# 3. The service
cat > /etc/systemd/system/eventgaruda.service <<'UNIT'
[Unit]
Description=EventGaruda (ASP.NET Core API + website)
After=network.target postgresql.service

[Service]
WorkingDirectory=/opt/eventgaruda/app
ExecStart=/usr/bin/dotnet /opt/eventgaruda/app/Marketplace4Travel.Api.dll
User=eventgaruda
Group=eventgaruda
Restart=always
RestartSec=5
KillSignal=SIGINT
SyslogIdentifier=eventgaruda
EnvironmentFile=/etc/eventgaruda.env

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable eventgaruda >/dev/null 2>&1
echo SETUP-OK
