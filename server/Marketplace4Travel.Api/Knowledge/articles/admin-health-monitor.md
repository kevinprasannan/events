---
title: How do I check the platform's health and performance?
audience: admin
keywords: health monitor, cpu, memory, disk, errors, response time, slow endpoints, services, alert limits, content health
---
**Overview → Health monitor** (Super admin only) refreshes every 30 seconds.

What it shows:
- Overall state with a banner.
- Tiles: app CPU, server memory, disk free, requests / answer time (average and 95%) / server errors in the last hour, database speed and size, uptime. Each tile has a small character whose mood follows its state.
- Services: email sent / failed, WhatsApp, AI calls and errors, payment gateway, payments, maps calls, background jobs, and a **firewall card** (on / off, rules blocking or monitoring, blocked / would block, waiting, check time).
- 24-hour charts and the slowest, busiest and failing API areas.

Steps:
1. Open **Overview → Health monitor**.
2. Set **alert limits** (CPU, memory, disk free, errors, answer time, database). Admins get a bell and email alert, at most once an hour per problem.
3. Press **Firewall (WAF)** to open the firewall settings.

Good to know:
- History is kept in memory, so it starts again after a restart.
- **Content health** (Marketplace → Content health) is different: it scores each listing's views, requests, bookings and rating. Its only action is **Take off sale** with a remark.
