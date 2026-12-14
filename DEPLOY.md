# EventGaruda live demo: https://events.i5inex.com (set up 14 Dec 2026)

- **Server:** 87.76.169.4, Ubuntu 24.04, **shared** with other sites run by aaPanel (foodnest, meat, scoreinfo, homefood): never touch their nginx files, containers or databases. Login `root` with the key `~/.ssh/eventgaruda_server` on the owner's PC (`ssh -i ~/.ssh/eventgaruda_server root@87.76.169.4`).
- **App:** `/opt/eventgaruda/app` (previous version in `app.old`), service `eventgaruda` (systemd, user `eventgaruda`, `127.0.0.1:5300`), ASP.NET 10 runtime from Ubuntu's packages. Logs: `journalctl -u eventgaruda -n 100 --no-pager`.
- **Settings and secrets:** `/etc/eventgaruda.env` (root only): PostgreSQL connection (database and user `eventgaruda` on the server's PostgreSQL 16, password made on the server), JWT key, demo data on (`Seed__DemoData`, `SampleData__Auto`), simulated payments, email confirmation off (no SMTP yet). Nothing of it is in git.
- **Data:** PostgreSQL database `eventgaruda`; uploads, private files and encryption keys in `/var/lib/eventgaruda` (back up both).
- **Web:** nginx site written by hand at `/www/server/panel/vhost/nginx/events.i5inex.com.conf` (copy in `deploy/events-nginx.conf`; it is not in aaPanel's site list, so don't create the same site in the panel). Certificate from Let's Encrypt by certbot (webroot `/var/www/eventgaruda-acme`), renewed by `certbot.timer`, nginx reloaded after renewal.
- **Update:** from the repository on the PC, `bash deploy/publish-events.sh` (builds here, uploads, swaps the app folder, restarts, checks health). First-time setup: `deploy/events-server-setup.sh`.
- **Demo logins:** as on the PC (admin@marketplace4travel.com / Admin@1234, test agencies Demo@1234). Public address: change them before real users come.

# Deploy on Ubuntu (PostgreSQL + Nginx)

No live server yet. When the new server is ready, add a "The live server" section here (address, paths, release notes with their database scripts and backups, newest first).

## A new server


This guide sets up Marketplace4Travel on an Ubuntu 22.04/24.04 server that already has PostgreSQL, at your domain (written `your-domain.com` below).

The app runs as a systemd service on `127.0.0.1:5000`. Nginx serves the domain and adds HTTPS (Let's Encrypt).

Files in `deploy/`:
| File | What it is |
|---|---|
| `marketplace4travel.service` | systemd service |
| `marketplace4travel.env.example` | settings and secrets → `/etc/marketplace4travel.env` |
| `nginx-site.conf` | Nginx site |
| `update.sh` | build the latest code and restart (first install and every update) |

## 1. Point the domain
Create a DNS **A record**: `your-domain.com` → the server's public IP. Open ports 80 and 443 in the server firewall.

## 2. Install the tools (once)
```bash
sudo apt update
sudo apt install -y nginx git rsync curl certbot python3-certbot-nginx
# .NET 10 SDK (builds and runs the app). On Ubuntu 24.04 it's in the Ubuntu archive:
sudo apt install -y dotnet-sdk-10.0
#   If apt can't find it, use Microsoft's packages: https://learn.microsoft.com/dotnet/core/install/linux-ubuntu
# Node.js 20+ (builds the website)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
dotnet --version && node --version
```

## 3. Create the database (once)
```bash
sudo -u postgres psql <<'SQL'
CREATE USER m4t WITH PASSWORD 'choose-a-strong-password';
CREATE DATABASE marketplace4travel OWNER m4t;
SQL
```
The app creates its tables by itself on the first start.

## 4. Get the code (once)
```bash
sudo mkdir -p /opt && cd /opt
sudo git clone <your GitHub repository URL> marketplace4travel
sudo chown -R $USER: /opt/marketplace4travel
```
The repository is private, so log in to GitHub when asked. On a server, a read-only deploy key or a personal access token is easiest.

## 5. Settings and secrets (once)
```bash
sudo cp /opt/marketplace4travel/deploy/marketplace4travel.env.example /etc/marketplace4travel.env
sudo chown root:www-data /etc/marketplace4travel.env && sudo chmod 640 /etc/marketplace4travel.env
sudo nano /etc/marketplace4travel.env
```
Fill in at least these values:
- the database password in `ConnectionStrings__Default`;
- `Jwt__Key` (make one with `openssl rand -base64 48`);
- `Seed__AdminPassword` for the first admin.

Add SMTP and Razorpay keys when ready. `Seed__DemoData` must stay `false`: demo logins, OTP master code and test payments are for development only.

## 6. Service and website (once)
```bash
cd /opt/marketplace4travel
sudo cp deploy/marketplace4travel.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable marketplace4travel
bash deploy/update.sh                      # builds, installs to /var/www/marketplace4travel, starts the service

sudo cp deploy/nginx-site.conf /etc/nginx/sites-available/your-domain.com
sudo ln -s /etc/nginx/sites-available/your-domain.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your-domain.com  # HTTPS + redirect, renews automatically
```
Open https://your-domain.com and log in as the admin from step 5. Change the admin password after the first login.

## 7. Updating later
```bash
cd /opt/marketplace4travel && bash deploy/update.sh
```

## 8. Back up (important)
| What | Where | How |
|---|---|---|
| Database | PostgreSQL `marketplace4travel` | `pg_dump -U m4t -h localhost marketplace4travel > m4t-$(date +%F).sql` (daily cron) |
| Encryption keys | `/var/lib/marketplace4travel/keys` | Copy it. Without it, saved price-API keys can't be read |
| Resale tickets (private) | `/var/lib/marketplace4travel/private-files` | Copy it |
| Uploaded images | `/var/lib/marketplace4travel/uploads` | Copy it |
| Settings | `/etc/marketplace4travel.env` | Keep a secure copy |

## Troubleshooting
- Logs: `sudo journalctl -u marketplace4travel -n 200 --no-pager`.
- "Jwt:Key must be set": `Jwt__Key` is missing or shorter than 32 characters.
- "No admin exists": set `Seed__AdminPassword` and restart.
- Database errors: check the connection string, and that the user owns the database.
- 502 Bad Gateway from Nginx: the service isn't running. Check the logs, then `sudo systemctl status marketplace4travel`.

## Notes
- **Visitor IPs:** the app trusts the `X-Forwarded-For` header from Nginx on the same server, which gives the real visitor IP for rate limits and logs. If Nginx runs on another machine, add its IP as `Proxy__KnownProxies__0`.
- **Schema changes:** the database is created with `EnsureCreated` (no migrations yet). Before changing the schema on a server with real data, add EF Core migrations; otherwise new tables or columns won't be created on an existing database.
- **Search** ignores upper/lower case on every database.

## Live payment gateway (MP4)

The keys can also be entered on screen: *Admin → Keys & Gateways* (Super admin). They are stored encrypted and win over this file. The steps below are the file way.

MP4 collects plans, platform-fee bills, service bills and wallet top-ups through its own gateway. To switch the live site to real payments:

1. **Razorpay account:** complete KYC and turn on **Subscriptions** (needed for auto-renew) in the Razorpay dashboard.
2. **Keys:** Dashboard → Settings → API Keys → generate **live** keys. Put them **only** in `/etc/marketplace4travel.env` on the server. Never send them by chat or email or commit them:
   ```bash
   Payments__Provider=Razorpay
   Payments__Razorpay__KeyId=rzp_live_...
   Payments__Razorpay__KeySecret=...
   Payments__Razorpay__WebhookSecret=...   # any long random text, the same as in step 3
   ```
3. **Webhook:** Dashboard → Settings → Webhooks → add `https://your-domain.com/api/payments/webhook/razorpay` with the same secret, and these events:
   - `payment.captured`, `order.paid`;
   - `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`.
4. **Restart:** `sudo systemctl restart marketplace4travel`, then check `/api/payments/config` shows `"provider":"Razorpay"`.
5. **First real test:** buy the cheapest plan with a test agency, refund it from the Razorpay dashboard, then turn on auto-renew and cancel it.
6. **Rules:** in *Admin → Payments & payouts*, check "Plans: online only", "Platform fees: online only" and "Offer auto-renew".

Paytm instead: `Payments__Provider=Paytm`, `Payments__Paytm__Mid`, `Payments__Paytm__MerchantKey`, `Payments__Paytm__Website=DEFAULT`, `Payments__Paytm__Live=true`. Paytm still needs a first test with real staging keys, and it has no auto-renew yet.

## Document scanner (OCR)

The passport / PAN card scanner uses Google Gemini. Put the key **only** in `/etc/marketplace4travel.env`, never in chat, email or git:
```bash
Ocr__Provider=Gemini
Ocr__Gemini__ApiKey=...            # Google AI Studio key with billing on (paid tier)
# Ocr__Gemini__Model=gemini-2.5-flash
```
Restart the service, then switch the scanner on and set the price and limits in *Admin → Payments & payouts → Document scanner*. Scans are charged from the agencies' prepaid wallets.
