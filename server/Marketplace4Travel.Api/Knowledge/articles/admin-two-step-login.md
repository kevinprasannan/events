---
title: How does two-step login and idle logout work for {brand} admins?
audience: admin
keywords: two-step login, 2fa, login code, admin security, idle logout, session, 30 minutes
---
{brand} admin logins can require a second step: after the password, a code is sent and must be entered.

Switch it on:
1. Open **Settings → Admin Team → Login security** (Super admin).
2. Switching it on or off needs a code that you actually received, so check your email first.
3. Once on, every admin enters the password, then the code sent to them (valid about 10 minutes). A code alone is not accepted for admins.

Sessions:
- Admin sessions last 2 hours.
- After **30 minutes without activity** you are logged out ("You were logged out after 30 minutes without activity"). Activity in any tab counts.
- Logouts are recorded in the Audit log ("Logged out" / "Logged out after 30 minutes idle").

Also:
- After each login, the **Last login** line shows your previous login and any failed attempts since.
- Critical security alerts (account, admin, settings) carry a device details card: time, IP, location, browser and device.
- An admin login does admin work only; to see agency screens, a Super admin uses **Switch to agency**.
