---
title: How does the web application firewall (WAF) work and how do I switch rules to Block?
audience: admin
keywords: waf, firewall, security filter, attack patterns, sql injection, scanner probes, bad bots, rate limit, monitor, block, let in
---
The WAF checks every page and API call. **Settings → All settings → Web application firewall (WAF)** (Super admin; also the **Firewall (WAF)** button on the Health monitor).

Rules:
- **Attack patterns**: SQL injection, script injection, path traversal, command injection.
- **Scanner probes**: requests for well-known admin / config paths of other systems.
- **Bad bots**: attack-tool signatures and website pages with no browser signature.
- **Rate limit per IP**: requests a minute; in Block mode the address waits some minutes.

Each rule is **Off**, **Monitor** (logs what it would block, blocks nothing) or **Block**. All rules start in **Monitor**.

Steps:
1. Leave rules in Monitor for a while and check **would block** counts and the last 100 caught.
2. Use **Test a request** to see how a sample would be treated.
3. Add allowed addresses or skip paths if a real user is caught.
4. Switch a rule to **Block** when you are happy with what it catches.
5. Under **connections waiting**, press **Let in** to release an address.

Good to know:
- Blocked requests get a "blocked by the security filter" message.
- Blocks are logged in the Audit log and admins get at most one alert an hour.
- The screen shows the average check time.
