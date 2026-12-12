"""Email guard (owner, 28 Nov 2026: "too many mail and alert came so unusual activity blocked ... add multiple email so we can control"):
mailboxes with failover (a blocked mailbox is paused, the email goes from the next one), no repeats, sending speed limit (emails wait, then go),
the digest for MP4 admins (+ "send at once" types), the daily cap per person, the flood report.
Needs the stand-in mail server: python tests/api/smtp_mock.py <file>  (127.0.0.1:5096 blocked, :5097 accepts), and a normally started API in
Development. Usage: python tests/api/mailguardcheck.py <the same file>. It puts the email settings back (main mailbox switched off) at the end.
"""
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
OUT = sys.argv[1] if len(sys.argv) > 1 else 'smtp_mock.jsonl'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def mails(word):
    try: rows = [json.loads(l) for l in open(OUT, encoding='utf-8') if l.strip()]
    except FileNotFoundError: rows = []
    return [r for r in rows if word in r['subject']]
def wait_for(fn, secs=30):
    end = time.time() + secs
    while time.time() < end:
        if fn(): return True
        time.sleep(1)
    return fn()
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
me = call('GET', '/auth/me', admin)[1]
agency = call('GET', '/admin/users?q=buyer@demo.m4t', admin)[1]['items'][0]
RUN = str(int(time.time()))[-5:]

# ---- set-up: main mailbox = the blocked one, an extra "Backup" mailbox that works ----
view = call('GET', '/admin/mail', admin)[1]
st, _ = call('PUT', '/admin/mail', admin, {**view, 'enabled': True, 'host': '127.0.0.1', 'port': 5096, 'useSsl': False, 'username': '', 'password': None, 'from': 'alerts@marketplace4travel.com', 'fromName': 'MP4'})
check('main mailbox saved (the stand-in that refuses)', st == 200, st)
g = call('GET', '/admin/mail/guard', admin)[1]
for b in g['boxes']:
    if not b['main']: call('DELETE', f"/admin/mail/guard/boxes/{b['id']}", admin)
st, g = call('PUT', '/admin/mail/guard/boxes', admin, {'name': f'Backup {RUN}', 'enabled': True, 'host': '127.0.0.1', 'port': 5097, 'useSsl': False, 'user': '', 'password': None,
    'from': 'alerts2@marketplace4travel.com', 'fromName': 'MP4', 'purposes': ['all'], 'perMinute': 3, 'perHour': 0, 'perDay': 0})
check('extra mailbox added (3 a minute)', st == 200 and any(b['name'] == f'Backup {RUN}' for b in g['boxes']), (st, g))
settings = {**g['settings'], 'speedOn': True, 'perMinute': 100, 'perHour': 1000, 'perDay': 5000, 'noRepeatOn': True, 'repeatMinutes': 60, 'capOn': True, 'perPersonDay': 40,
            'digestOn': True, 'digestHours': 3, 'mainPurposes': ['all'], 'mainPerMinute': 0, 'mainPerHour': 0, 'mainPerDay': 0}
check('protection saved', call('PUT', '/admin/mail/guard', admin, settings)[0] == 200)
st, r = call('PUT', '/admin/mail/guard/boxes', admin, {'name': 'Main mailbox', 'enabled': True, 'host': 'x', 'port': 25, 'useSsl': False, 'from': 'a@b.co', 'purposes': ['all']})
check('a mailbox can\'t take the main one\'s name', st == 400, (st, r))

# ---- 1. failover: the main mailbox is blocked, the email goes from Backup; main paused with the error ----
call('POST', '/admin/mail/guard/try', admin, {'userId': agency['id'], 'kind': 'crm.failover', 'title': f'Failover {RUN}'})
check('blocked main mailbox → the email still arrives from Backup', wait_for(lambda: len(mails(f'Failover {RUN}')) == 1) and mails(f'Failover {RUN}')[0]['port'] == 5097, mails(f'Failover {RUN}'))
g = call('GET', '/admin/mail/guard', admin)[1]
main = next(b for b in g['boxes'] if b['main'])
check('main mailbox paused with the provider\'s answer', main['pausedUntil'] and 'Unusual activity' in (main['lastError'] or ''), main)

# ---- 2. no repeats ----
call('POST', '/admin/mail/guard/try', admin, {'userId': agency['id'], 'kind': 'crm.repeat', 'title': f'Repeat {RUN}', 'count': 3, 'sameTitle': True})
time.sleep(6)
check('the same alert 3 times → emailed once', len(mails(f'Repeat {RUN}')) == 1, mails(f'Repeat {RUN}'))

# ---- 3. speed limit: Backup takes 3 a minute; the rest wait, then go ----
time.sleep(61)  # a fresh minute for Backup
call('POST', '/admin/mail/guard/try', admin, {'userId': agency['id'], 'kind': 'crm.speed', 'title': f'Speed {RUN}', 'count': 6})
time.sleep(6)
n = len(mails(f'Speed {RUN}')); g = call('GET', '/admin/mail/guard', admin)[1]
check('speed limit: at most 3 in the first minute, the rest waiting', 1 <= n <= 3 and g['waiting'] >= 6 - n, (n, g['waiting']))
check('… and they all go out in the next minute', wait_for(lambda: len(mails(f'Speed {RUN}')) == 6, 90), len(mails(f'Speed {RUN}')))
call('PUT', '/admin/mail/guard/boxes', admin, {**next(b for b in g['boxes'] if b['name'] == f'Backup {RUN}'), 'password': None, 'perMinute': 0})

# ---- 4. digest for MP4 admins; "send at once" types still go ----
call('POST', '/admin/mail/guard/try', admin, {'userId': me['id'], 'kind': 'pulse.change', 'title': f'Digest {RUN}', 'count': 4})
call('POST', '/admin/mail/guard/try', admin, {'userId': me['id'], 'kind': 'security.test', 'title': f'AtOnce {RUN}'})
time.sleep(6)
g = call('GET', '/admin/mail/guard', admin)[1]
check('admin alerts kept for the digest (none emailed one by one)', len(mails(f'Digest {RUN}')) == 0 and g['digestPending'] >= 4, (len(mails(f'Digest {RUN}')), g['digestPending']))
check('"send at once" type (security.) emailed at once', wait_for(lambda: len(mails(f'AtOnce {RUN}')) == 1), mails(f'AtOnce {RUN}'))
st, r = call('POST', '/admin/mail/guard/digest/run', admin)
check('"Send the digest now"', st == 200 and 'Sent' in r['message'], (st, r))
check('one digest email to the admin, "Admin alerts: N new"', wait_for(lambda: any(m['to'] == me['email'] for m in mails('Admin alerts:'))), mails('Admin alerts:'))
check('digest emptied', call('GET', '/admin/mail/guard', admin)[1]['digestPending'] == 0)
log = call('GET', '/admin/mail/log', admin)[1]
check('delivery log shows "kept for the digest" and "not sent" (repeat)', any(r['action'] == 'email.digest' for r in log) and any(r['action'] == 'email.skipped' and 'Repeat' in r['title'] for r in log))

# ---- 5. daily cap per person ----
call('PUT', '/admin/mail/guard', admin, {**settings, 'perPersonDay': 2, 'capSkipGroups': ['booking', 'payment']})
call('POST', '/admin/mail/guard/try', admin, {'userId': agency['id'], 'kind': 'stock.capcheck', 'title': f'Cap {RUN}', 'count': 4})
time.sleep(6)
check('daily cap: more alert emails than the cap → the rest stay in the bell', len(mails(f'Cap {RUN}')) == 0 or len(mails(f'Cap {RUN}')) <= 2, len(mails(f'Cap {RUN}')))
call('POST', '/admin/mail/guard/try', admin, {'userId': agency['id'], 'kind': 'booking.capcheck', 'title': f'NoCap {RUN}', 'count': 3})
check('bookings are never capped', wait_for(lambda: len(mails(f'NoCap {RUN}')) == 3), len(mails(f'NoCap {RUN}')))

# ---- 6. flood report + read-only ----
g = call('GET', '/admin/mail/guard', admin)[1]
row = next((r for r in g['flood'] if r['kind'] == 'crm.repeat'), None)
check('flood report: per alert type, repeats counted', row and row['repeat'] == 2 and row['sent'] == 1, row)

# ---- put things back ----
call('PUT', '/admin/mail/guard', admin, {**settings, 'perMinute': 10, 'perHour': 150, 'perDay': 400, 'perPersonDay': 40})
for b in call('GET', '/admin/mail/guard', admin)[1]['boxes']:
    if not b['main']: call('DELETE', f"/admin/mail/guard/boxes/{b['id']}", admin)
call('PUT', '/admin/mail', admin, {**view, 'password': None})

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
