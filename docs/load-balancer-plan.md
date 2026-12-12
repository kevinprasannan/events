# Load balancer plan (Marketplace4Travel)

Owner, 25 Nov 2026: "when load is increased I planned to put an LB, can you plan for that" (plan only, nothing built yet).

## When to add it
Watch Admin → Overview → **Health monitor**. Plan the second server when, at the busy hours, for several days:
- CPU of the app stays above **60%**, or server memory above **80%**;
- the 95% answer time stays above **1.5 s**;
- the database answers slower than **100 ms**.

A load balancer adds web servers; it does **not** make slow database work faster. Do the "Scale work" list in `CLAUDE.md` first (flight search and route list load every listing, dashboard counters, missing indexes): it is the cheaper win and is needed anyway.

## What in the code assumes one server today (fix before the 2nd server)
| # | Today | Problem with 2+ servers | Fix |
|---|---|---|---|
| 1 | 24 background jobs run in every copy of the app (monthly fee bills, subscription reminders, payment reminders, CRM reminders, ROE, market price refresh, mailbox reader, home showcase, escalations, …) | Done twice: **two fee bills, double reminders, sellers charged twice for price checks, the same email read twice** | Run jobs in **one place only**: a setting `Jobs:Enabled` (on for one "worker" copy, off on the web copies) **plus** a PostgreSQL advisory lock per job so two never run at once by mistake |
| 2 | Encryption keys (Data Protection) in a `keys` folder on the server | Secrets saved on one server (gateway keys, SMTP, NEXA, AI keys) can't be read on the other | Keep the keys in the **database** (or one shared folder), same application name |
| 3 | Uploaded files (`uploads`, private `private-files`) on the server's disk | A picture uploaded to server A is missing on server B | **Object storage** (S3-compatible: AWS S3, DigitalOcean Spaces, Cloudflare R2, MinIO) or one shared network folder |
| 4 | Settings kept in memory after loading (WhatsApp rules, email rules, logo in use, CMS SEO, trust / look-to-book / ROE caches) | Admin changes a setting on server A, server B keeps the old one | **Redis**: a "settings changed" message tells every server to reload; or short cache times (1 min) |
| 5 | Rate limits and look-to-book counters per server (in memory) | Limits become 2× with 2 servers | Count in **Redis** (or set the main limits on the load balancer) |
| 6 | Email / WhatsApp queue in memory | Messages waiting are lost when a server restarts during a deploy | **Outbox table** in the database (already on the scale list); the worker sends |
| 7 | Invoice numbers and journal numbers counted at save time | Two servers can give the same number at the same moment | Database **sequence** or a unique index with retry |
| 8 | Health monitor history in memory | Each server shows only its own requests | Show the server name on the page; later send the figures to one place (Redis / Prometheus + Grafana) |
| 9 | Forwarded headers trust the local nginx | Behind a new load balancer the agent's IP (audit log, look-to-book, rate limits) would be the balancer's | Add the load balancer's address to the trusted proxies |
| 10 | `/api/health` answers "ok" without checking the database | The balancer keeps sending traffic to a server whose database link is broken | A **ready** check that also pings the database |

Logins need no change: they are JWT tokens, so any server can serve any request and **no sticky sessions** are needed. The database is already PostgreSQL (shared). Payment and email webhooks work on any server.

Estimated work for the table above: about **3–4 working sessions**, done and tested with two copies of the app on one machine before any new server is bought.

## The set-up, in steps
**Step 1: two copies on the same machine (cheap test).** nginx (already there) sends traffic to two copies of the app on two ports; one copy also runs the jobs. Proves the fixes above, gives zero-downtime deploys (update one copy, then the other). Only if the current server has spare CPU / memory, and it is shared with other products, so keep it short.

**Step 2: MP4 on its own servers (recommended once real agencies join).**
- **Load balancer**: a managed one (DigitalOcean / AWS / Azure load balancer) or Cloudflare in front; HTTPS ends there; health check `/api/health/ready`.
- **2 web servers** (start with 2 vCPU / 4 GB each), the app with `Jobs:Enabled=false`.
- **1 worker server** (can be small) with `Jobs:Enabled=true`: background jobs, email / WhatsApp sending, mailbox reading.
- **PostgreSQL on its own server** (or managed PostgreSQL) with daily backups, **PgBouncer** for connections; later a read copy for reports.
- **Redis** (small, managed is fine): settings changes, rate limits, cache.
- **Object storage** for uploads and private files (private bucket for passports / proofs, signed links).
- **CDN** (Cloudflare) for the website's pictures, scripts and styles.
- Deploys: update servers one at a time (the balancer drains a server first); database scripts run before the new code.

**Step 3: growth.** Add web servers when the Health monitor says so (they are all the same); a read copy of the database for Accounts, reports and Live Monitor; central logs and monitoring (Grafana / Prometheus or the cloud's own).

## Two ways to spread the load
1. **Tool based**: a load balancer product (nginx / HAProxy, free; or a managed cloud balancer, ~$12 a month) spreads every request by its setting: round robin (default), weighted (`weight=3`), least connections (`least_conn`) or sticky (`ip_hash`); a server that stops answering is skipped. No code for the spreading itself.
2. **Code based**: MP4 itself gives each user a server at login, by an admin setting (below). Chosen by the owner.
Both need the multi-server fixes in the table above (jobs once, shared keys, shared files, settings reload).

## Chosen approach: code-based spreading, set from an admin screen (owner, 25 Nov 2026)
Owner: "code based only, enough admin setting based". No load balancer product: MP4 itself hands each user a server.

**Admin → Settings → Servers** (new screen):
- the list of app servers: name, address (`https://app1.marketplace4travel.com` …), **weight**, on / off, optional region (India / UAE / US);
- the **method**: round robin, weighted, least busy (each server reports its running requests and CPU, as on the Health monitor), or by region (UAE agencies to a Dubai server);
- **pin** an agency to a server (for a very heavy agency or a test);
- each server's live state: up / down, last answer, load, users on it; a server that stops answering is skipped automatically; "drain" a server before updating it (no new users, current users moved on their next call).

**How it works:**
1. The agent logs in on the main address (the "entry" server). After the password, MP4 picks a server by the admin's method and returns the login token **plus that server's address**.
2. The browser / app sends all further calls to that server. The token works on every server (same signing key), so no second login.
3. If that server fails (3 errors or no answer), the browser asks the entry server for another one and carries on: no logout, the user only sees a short "reconnecting".
4. The entry server checks every server every 30 seconds (`/api/health/ready`); down or drained servers get no new users.

**Kept in code too, so no extra tools are needed** (instead of Redis / object storage in the table above):
- settings changes: a "settings version" in the database that each server checks every 30 seconds and reloads (instead of Redis);
- rate limits and look-to-book: counted in the database (a little slower than Redis, fine at this size);
- uploads and private files: stored **in the database** (or always sent to one "file" server) instead of object storage, so every server can serve them;
- background jobs: one server is marked "runs the jobs" on the same admin screen, plus a database lock so two never run at once.

**Outside the code (still needed):** the extra servers; a DNS record + HTTPS certificate per server (Let's Encrypt, free); the same `/etc/marketplace4travel.env` (same signing key, database) on every server; CORS allowing the main address.

**Weak point and its cover:** the entry server is needed to log in and to switch servers. Cover: the app keeps the list of servers it was given, so if the entry server is down, logged-in users carry on and can switch among the others; give the entry server two addresses (two DNS A records) when there are 3+ servers.

**Extra work:** about **2–3 sessions** for the Servers screen, assignment and switch-over, on top of the 3–4 sessions of multi-server fixes. Built and tested with two copies on one machine first.

## Rough monthly cost (Step 2, cloud list prices, to be checked)
Load balancer ~ $12, 2 web servers ~ $48, worker ~ $12–24, managed PostgreSQL ~ $30–60, Redis ~ $15, object storage + CDN ~ $5–10. About **$120–170 a month**, versus a single server today.

## Decisions for the owner (later)
1. Cloud: stay on the current host, or DigitalOcean / AWS / Azure (India region: Mumbai / Bangalore).
2. Managed database or self-run PostgreSQL.
3. Object storage provider for uploads (passport scans and proofs stay private either way).
4. Hosting for the new brand: a dedicated server (not shared with other products) is recommended before the real launch.

## Built (26 Nov 2026): code based, off until switched on
Status: built and tested with two copies on one PC (round robin, weighted, drain, pins, region, failover in the browser, settings reload,
shared encryption keys, shared files, jobs moving to the other server when the jobs server stops). **Off by default**: one server runs
exactly as before. Still to do later (not needed to start): email / WhatsApp waiting list in a table (messages waiting during a restart are
lost, as today), invoice / journal numbering with a database sequence, rate limits shared between servers (each server counts its own).

**To switch on (every server):** run `deploy/sql/2026-11-26-cluster.sql` once, then add to `/etc/marketplace4travel.env` on each server:
```
Cluster__Enabled=true
Cluster__NodeId=node-1            # unique per server
Cluster__NodeName=Mumbai 1        # shown on Admin → Settings → Servers
Cluster__NodeUrl=https://app1.marketplace4travel.com   # this server's own address (DNS + HTTPS certificate)
Cors__Origins__0=https://marketplace4travel.com          # the main address, so the browser may call this server
```
Same database, same `Jwt__Key`, same other settings on all servers. The main address (entry server) can itself be one of the servers. The
first server to start copies its `keys` folder into the database; the others then read the same keys. Each server keeps its own `uploads`
and `private-files` folders; the files are copied between them through the database (`StoredFiles`).

Then Admin → Settings → **Servers**: method (round robin / weighted / least busy / by region), weight, region, takes agents, drain (before
updating a server), pinned agencies, the server that runs the background jobs (automatic = any server that is up; the jobs move by
themselves about a minute after their server stops).

Code: `Infrastructure/Cluster.cs` (`Cluster`, `ClusterService`, `ClusterJob`, `LeaderOnly<T>` / `AddOnceJob<T>`, `ClusterSettingsInterceptor`,
`DbXmlRepository`), `lib/api.ts` (`ensureServer`, switch-over), `pages/admin/AdminServers.tsx`; tests `tests/api/clustercheck.py`,
`tests/e2e/clusterswitch.mjs` (two copies: A on 5082, B on 5083; see the test files for the settings).
