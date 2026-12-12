---
title: How do I find suspicious logins and block an IP or country?
audience: admin
keywords: access security, ip security, suspicious login, block ip, block country, sign out everywhere, impossible travel, vpn, password guessing
---
**Overview → Access & IP security** (Super admin only) shows logins by country and network and flags unusual activity.

Rules that raise a flag: impossible travel (two countries within a few hours), a new country for an account, an admin login outside the admin countries, password guessing from one address, many failed logins on one account, one address with many accounts, VPN / data centre, and too many code requests.

Tabs:
1. **Suspicious**: each case with **Block IP**, **Block country** or **Sign out everywhere**.
2. **By country** and **Logins** (address, country, city, network, browser).
3. **Blocks**: a blocked address is refused everywhere; a blocked country can't log in, ask for codes or sign up. You can't block your own address or country.
4. **Settings**: the look-up service (and its key), rule limits, automatic blocks of guessing addresses.

**Sign out everywhere** ends all sessions of that account (and its staff logins); the account is told.

Super admins get bell and email alerts, once an hour per case. The place look-up needs a working look-up service; a free one may be rate-limited, so add a key in Settings.
