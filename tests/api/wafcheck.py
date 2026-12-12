"""Web application firewall (30 Nov 2026): Monitor logs only, Block stops attack patterns / scanner probes / bad bots / too many requests,
normal travel text is never caught, the admin's own WAF calls never wait, dry-run test, speed figure. Puts the defaults back at the end.
Normal API (Development, WAF on: not with tests/run-suites.sh). Usage: python tests/api/wafcheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, sys, urllib.request, urllib.error, urllib.parse
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def raw(method, url, token=None, body=None, agent='Mozilla/5.0 (test)'):
    req = urllib.request.Request(url, method=method, data=None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode()),
                                 headers={'Content-Type': 'application/json', 'User-Agent': agent})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(errors='replace'); return r.status, t
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors='replace')
def call(method, path, token=None, body=None, agent='Mozilla/5.0 (test)'):
    st, t = raw(method, API + '/api' + path, token, body, agent)
    try: return st, json.loads(t) if t else None
    except Exception: return st, t
waf_blocked = lambda r: r[0] == 403 and 'security filter' in str(r[1])

admin = call('POST', '/auth/login', body={'identifier': 'admin@marketplace4travel.com', 'password': 'Admin@1234'})[1]['token']
st, v = call('GET', '/admin/waf', admin)
check('admin screen: on, every rule Monitor by default', st == 200 and v['settings']['enabled'] and all(v['settings'][k] == 'Monitor' for k in ['patterns', 'probes', 'bots', 'rate']), v and v['settings'])
base = v['settings']
put = lambda **kw: call('PUT', '/admin/waf', admin, {**base, **kw})
sqli = "/marketplace?q=" + urllib.parse.quote("1' or '1'='1")

# Monitor: logged, not blocked
r = call('GET', sqli)
check('Monitor: an SQL injection goes through', not waf_blocked(r), r[0])
ev = call('GET', '/admin/waf', admin)[1]['events']
check('Monitor: logged as "Monitored"', any(e['rule'] == 'SQL injection' and e['action'] == 'Monitored' for e in ev), ev[:2])

# Block
check('Super admin saves Block', put(patterns='Block', probes='Block', bots='Block')[0] == 200)
check('Block: SQL injection in the query', waf_blocked(call('GET', sqli)))
check('Block: script in a JSON body', waf_blocked(call('POST', '/contact', body={'name': 'x', 'email': 'a@b.c', 'message': '<script>alert(document.cookie)</script>'})))
check('Block: double-encoded traversal', waf_blocked(call('GET', '/marketplace?f=' + urllib.parse.quote(urllib.parse.quote('../../etc/passwd')))))
check('Block: command injection', waf_blocked(call('GET', '/marketplace?q=' + urllib.parse.quote('x; cat /etc/passwd |'))))
check('Block: scanner probe /wp-login.php', raw('GET', API + '/wp-login.php')[0] == 403)
check('Block: scanner probe /.env', raw('GET', API + '/.env')[0] == 403)
check('Block: attack tool signature', waf_blocked(call('GET', '/i18n/langs', agent='sqlmap/1.7.2#stable')))
check('Block: website page with no browser signature', raw('GET', API + '/about', agent='')[0] == 403)
# Never caught: normal travel text and rich text
check('clean: "Select seats near Union Square"', not waf_blocked(call('GET', '/marketplace?q=' + urllib.parse.quote('Select seats near Union Square, from Dubai'))))
check('clean: rich text with a link', not waf_blocked(call('POST', '/contact', body={'name': 'Ravi', 'email': 'r@x.in', 'message': "<p><b>Hi</b>, see <a href='https://example.com'>this</a>. O'Brien's group: 2-3 adults; drop 'n' go"})))
check('clean: API clients with their own signature', not waf_blocked(call('GET', '/i18n/langs', agent='python-requests/2.31')))

# Dry run
st, t = call('POST', '/admin/waf/test', admin, {'method': 'POST', 'path': '/api/x', 'query': '', 'body': '{"q":"1 UNION ALL SELECT password FROM users"}', 'agent': ''})
check('dry run: tells which rule would match', t['rule'] == 'SQL injection' and t['verdict'] == 'Would match', t)
check('dry run: clean text', call('POST', '/admin/waf/test', admin, {'path': '/api/search', 'body': 'Kerala backwaters 5 nights'})[1]['verdict'] == 'Clean')

# Rate limit: over the limit → 429 and the connection waits; the admin's WAF calls still work; release lets it in
put(patterns='Block', probes='Block', bots='Block', rate='Block', perMinute=60, blockMinutes=1)
codes = [call('GET', '/i18n/langs')[0] for _ in range(70)]
check('rate: over 60 a minute → 429', 429 in codes, codes[-5:])
check('rate: still waiting on the next call', call('GET', '/i18n/langs')[0] == 429)
st, v2 = call('GET', '/admin/waf', admin)
check("the admin's WAF screen never waits", st == 200 and any(w['rule'] == 'Rate limit' for w in v2['waiting']), (st, v2 and v2['waiting']))
check('release lets the connection in again', call('POST', '/admin/waf/release?ip=127.0.0.1', admin)[0] == 200 or call('POST', '/admin/waf/release?ip=::1', admin)[0] == 200)
for w in v2['waiting']: call('POST', f"/admin/waf/release?ip={urllib.parse.quote(w['ip'])}", admin)
check('after release: served again', call('GET', '/i18n/langs')[0] == 200)

# Speed + switch off
v3 = call('GET', '/admin/waf', admin)[1]
check('speed shown (average check well under 1 ms)', v3['checked'] > 50 and 0 < v3['avgMicros'] < 1000, (v3['checked'], v3['avgMicros']))
check('blocks counted', sum(x['blocked'] for x in v3['stats']) >= 8, v3['stats'])
put(enabled=False, patterns='Block', probes='Block', bots='Block', rate='Block', perMinute=600, blockMinutes=10)
check('Firewall off: nothing blocked', not waf_blocked(call('GET', sqli)))
st, _ = call('PUT', '/admin/waf', call('POST', '/auth/login', body={'identifier': 'test.premiumplusapi@test.m4t', 'password': 'Demo@1234'})[1]['token'], base)
check('agency refused', st == 403)
call('PUT', '/admin/waf', admin, base)  # defaults back: on, Monitor
print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
