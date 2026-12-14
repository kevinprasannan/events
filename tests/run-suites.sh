#!/bin/bash
# Runs API test suites, each on fresh demo data: stops the API, deletes the dev database, starts the API again, waits for it,
# then runs tests/api/<suite>.py. A suite whose first lines say "normally started", "normal API" or "sample data" gets a normal
# start (sample data on); the others get the test start (simulated payments / scanner, no sample data). Settings named in the
# suite's first lines (e.g. Ai__Simulated=true) are added either way.
#
# Usage (Git Bash, from anywhere):   bash tests/run-suites.sh visacheck slacheck buyerfeecheck > run.log
#   (send the output to a file: piping it into tail/grep can hang, because the API keeps running in the background)
#   All suites:                      bash tests/run-suites.sh $(ls tests/api/*.py | xargs -n1 basename | sed 's/\.py$//')
# Build first (the API runs with --no-build):  cd client && npm run build; cd ../server/Marketplace4Travel.Api && dotnet build
# Results: each suite ends with "FAILURES: none" (or "ALL PASSED"); anything else is a failure.
# Afterwards the API keeps running on the last suite's data: restart it for fresh demo data (CLAUDE.md -> Run it).
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
API="$ROOT/server/Marketplace4Travel.Api"
for s in "$@"; do
  powershell -c "Get-Process Marketplace4Travel.Api -ErrorAction SilentlyContinue | Stop-Process -Force" >/dev/null 2>&1
  sleep 2
  rm -f "$API/marketplace4travel.dev.db" "$API/marketplace4travel.dev.db-shm" "$API/marketplace4travel.dev.db-wal"
  HEAD="$(head -12 "$ROOT/tests/api/$s.py")"
  EXTRA="$(printf '%s' "$HEAD" | grep -oE '[A-Za-z0-9]+__[A-Za-z0-9_]+=[A-Za-z0-9.:/_-]*[A-Za-z0-9]' | sort -u | tr '\n' ' ')"
  if printf '%s' "$HEAD" | grep -qiE 'normally started|normal API|sample data'; then
    # The suite wants a normal start (Development settings, sample data filled by itself) plus the settings its header names.
    (cd "$API" && nohup env $EXTRA dotnet run --no-build --launch-profile http >/dev/null 2>&1 &)
    WAIT=45
  else
    (cd "$API" && nohup env Payments__Provider=Simulated Ocr__Provider=Simulated SampleData__Auto=false Deals__Watch=false ListingExpiry__Enabled=false PublicView__Default=Full ManualPay__TwoLevel=false ManualPay__Restrictions=false Platform__HandlesServiceIssues=true Platform__Handshakes=true Bookings__RequirePhone=false Roe__Provider=Simulated Ai__Simulated=true MailGuard__Enabled=false Waf__Enabled=false Registration__VerifyEmail=false Onboarding__RequireBusinessType=false $EXTRA dotnet run --no-build --launch-profile http >/dev/null 2>&1 &)
    WAIT=15
  fi
  for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:5082/api/health && break; sleep 2; done
  sleep $WAIT   # background jobs (sample data, escalation) start after boot
  echo "=== $s"
  (cd "$ROOT" && PYTHONIOENCODING=utf-8 timeout 300 python -u "tests/api/$s.py" 2>&1 | grep -v "^  ok")
done
