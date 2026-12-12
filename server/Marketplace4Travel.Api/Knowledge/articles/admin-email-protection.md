---
title: How do I stop too many alert emails and use several mailboxes?
audience: admin
keywords: email guard, mailboxes, speed limit, no repeats, daily cap, digest, admin alerts, smtp blocked, unusual activity
---
**Settings → All settings → Email & alerts → Protection & mailboxes** (Super admin edits) protects {brand}'s email from being blocked for sending too much.

Protections (all on by default):
1. **Mailboxes**: the main mailbox plus up to 6 more, each with its **jobs** (Everything, Login codes, Account emails, Bookings & business, {brand} admin alerts & digests, Sales reports) and its own limits a minute / hour / day. An email goes from the first free mailbox for its job. A mailbox that fails is paused for a while and the next one is tried. If all are busy, emails wait and are sent later.
2. **Speed limit** per mailbox. Login codes, account emails and "send at once" alerts never wait.
3. **No repeats**: the same email to the same address within an hour is sent once.
4. **Daily cap per person** for alert emails (bookings and payments are never capped). Over it, admins get the digest and agencies the bell only.
5. **Digest for {brand} admins**: admin alerts are collected and sent as one "Admin alerts: N new" email every few hours. Urgent kinds (security, health, refunds due, logins) go at once. Press **Send the digest now** to send it.

The **flood report** shows per alert type what was sent, put in the digest, skipped, capped, waited or failed. Mailbox cards show use, pauses, the last error, **Send again now** and a test.
