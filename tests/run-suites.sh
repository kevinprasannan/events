#!/bin/bash
# Runs API test suites, each on fresh demo data: stops the API, deletes the dev database, starts the API again
# (simulated payments and document scanner), waits for it, then runs tests/api/<suite>.py.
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
  rm -f "$API/marketplace4travel.dev.db"
  (cd "$API" && nohup env Payments__Provider=Simulated Ocr__Provider=Simulated SampleData__Auto=false Deals__Watch=false ListingExpiry__Enabled=false PublicView__Default=Full ManualPay__TwoLevel=false ManualPay__Restrictions=false Platform__HandlesServiceIssues=true Bookings__RequirePhone=false Roe__Provider=Simulated Ai__Simulated=true MailGuard__Enabled=false Waf__Enabled=false Registration__VerifyEmail=false Onboarding__RequireBusinessType=false dotnet run --no-build --launch-profile http >/dev/null 2>&1 &)
  for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:5082/api/public/search/options?category=Hotel && break; sleep 2; done
  sleep 15   # background jobs (price refresher, escalation) start after boot
  echo "=== $s"
  (cd "$ROOT" && PYTHONIOENCODING=utf-8 timeout 300 python -u "tests/api/$s.py" 2>&1 | grep -v "^  ok")
done
