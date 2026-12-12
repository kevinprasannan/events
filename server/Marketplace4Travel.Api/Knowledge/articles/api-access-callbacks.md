---
title: How do I use the {brand} booking API and booking callbacks?
audience: agency
keywords: api, api key, partner api, distribution api, callbacks, webhooks, availability, quote, book, my bookings, signature
---
**Network & channels → API & partners** holds your API keys, callbacks and documentation.

Two kinds of keys use the same calls (catalogue, availability, quote, book, my bookings, booking details, cancel):
- **Your API key** ({plan:PremiumPlusApi}): sells your own listings that have **In API** switched on, at your own net price.
- **Partner keys**: keys you give to partners, each with its own markup and credit. Included on {plan:PremiumPlusApi}; an add-on on {plan:PremiumPlus}.

Steps:
1. Open the **Your API key** tab: generate (or regenerate / revoke) the key and switch **In API** on for the listings to include.
2. Open **Partner keys** to make keys for partners.
3. Set a **callback** for a key: an https address and the events (booking created, confirmed, rejected, cancelled, cancellation requested / declined, ticketed, changed, payment). The signing secret is shown only once; press **New secret** for another.
4. Press **Test** to send a ping and see the answer.
5. The **Callbacks log** shows the last 100 deliveries; press **Resend** if needed. Failed deliveries are retried several times.
6. The **Docs** tab has the addresses, calls, examples and how to check the signature.

Callback settings and secrets: owner or Manager. Calls are rate limited per key.
