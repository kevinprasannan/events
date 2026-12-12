"""Payments & payouts: payments that didn't go through (owner, 28 Nov 2026: "if someone tried, pending also not getting information on
notification ... screen important goes last"). A payment started and not finished after N minutes, or failed, is told once to the agency
(how to try again) and to MP4 admins (bell); the summary tiles and the "Didn't go through" list.
Run on a normally started API with Payments__Provider=Simulated: python tests/api/payattemptcheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def notes(t, typ):
    n = call('GET', '/notifications', t)[1]; n = n.get('items', n) if isinstance(n, dict) else n
    return [x for x in n if x['type'] == typ]

admin = login('admin@marketplace4travel.com', 'Admin@1234')
buyer = login('test.premium@test.m4t')
call('POST', '/admin/payments/attempts/run', admin)  # first run only sets the starting point
before_b, before_a = len(notes(buyer, 'payment.incomplete')), len(notes(admin, 'payment.attempt'))

st, a = call('POST', '/payments/wallet-checkout', buyer, {'amount': 1000})
check('an agency starts a wallet top-up (not finished)', st == 200 and a.get('paymentId'), (st, a))
st, b = call('POST', '/payments/wallet-checkout', buyer, {'amount': 1500})
call('POST', f"/payments/{b['paymentId']}/failed", buyer, {'note': 'Card declined by the bank'})
st, r = call('POST', '/admin/payments/attempts/run', admin)
check('nothing told while the first one is still within its 15 minutes', st == 200 and r['alerted'] == 0, (st, r))
later = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=20)).strftime('%Y-%m-%dT%H:%M:%SZ')
st, r = call('POST', f'/admin/payments/attempts/run?at={later}', admin)
check('20 minutes later: both told (not finished + failed)', st == 200 and r['alerted'] >= 2, (st, r))
nb = notes(buyer, 'payment.incomplete')
check('the agency is told: nothing marked paid, try again, order no.', len(nb) - before_b == 2 and all('try again' in x['message'] for x in nb[:2]) and nb[0]['link'] == '/app/price-service', nb[:2])
na = notes(admin, 'payment.attempt')
check('admins get it in the bell, with the reason, linked to the list', len(na) - before_a >= 2 and any('Card declined' in x['message'] for x in na) and na[0]['link'] == '/admin/payments?tab=attempts', na[:2])
st, r = call('POST', f'/admin/payments/attempts/run?at={later}', admin)
check('told once only', r['alerted'] == 0, r)

st, s = call('GET', '/admin/payments/summary', admin)
check('summary tiles: failed this week, payouts due, paid today', st == 200 and s['failedWeek'] >= 1 and 'payoutsDue' in s and 'paidToday' in s, (st, s))
st, l = call('GET', '/admin/payments?attempts=true', admin)
row = next((x for x in l if x['id'] == b['paymentId']), None)
check('"Didn\'t go through" list: both, with the reason and what it was for', any(x['id'] == a['paymentId'] for x in l) and row and row['failureReason'] == 'Card declined by the bank' and 'Wallet' in row['what'], row)
check('a paid payment is not in that list', all(x['status'] != 'Paid' for x in l))
st, v = call('PUT', '/admin/payments/attempt-settings', admin, {'enabled': True, 'minutes': 30, 'alertPayer': True, 'alertAdmins': True})
check('settings: minutes saved', st == 200 and v['minutes'] == 30, (st, v))
call('PUT', '/admin/payments/attempt-settings', admin, {'enabled': True, 'minutes': 15, 'alertPayer': True, 'alertAdmins': True})

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
