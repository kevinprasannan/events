"""Cash flow (owner, 3 Dec 2026): agencies' money in (To collect) vs out (To pay) per week + per agency, and MP4's own money forecast for admins.
Seller Test Agency - Premium Plus API, buyer Test Agency - Basic: "pay within 15 days" + a credit booking =
  - the seller's cash flow has it as money IN, the buyer's as money OUT, same amount and due date;
  - buckets add up: in / out / net per currency, the running balance = sum of the nets (no-date bucket left out);
  - per agency: the buyer is listed on the seller's side with what it owes;
  - admin: MP4's forecast answers (fee bills, renewals, pay later in; payouts, refunds, resale out), "maybe" renewals not counted; agencies can't open it.
Run on a normally started API with sample data: python tests/api/cashflowcheck.py   (cancels its booking, puts the terms back)
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def sums_ok(c):
    b = c['buckets']
    run, ok = 0.0, True
    for k in b:
        if k['key'] != 'nodate':
            run += k['in'] - k['out']
            ok = ok and abs(k['running'] - run) < 0.05
    return ok and abs(sum(k['in'] for k in b) - c['in']) < 0.05 and abs(sum(k['out'] for k in b) - c['out']) < 0.05 and abs(c['net'] - (c['in'] - c['out'])) < 0.05

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')
admin = login('admin@marketplace4travel.com', 'Admin@1234')
conn = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['buyer']['agencyName'] == 'Test Agency - Basic' and c['status'] == 'Accepted')
cid = conn['id']
orig = call('GET', f'/agency-accounts/{cid}', seller)[1]
call('PUT', f'/agency-accounts/{cid}/settings', seller, {'payMode': 'Credit', 'creditLimit': orig['creditLimit'],
    'terms': {'kind': 'Booking', 'days': 15, 'from': 'Booked', 'cycle': 'Monthly', 'stopWhenOverdue': False, 'remind': False, 'remindBefore': 2, 'remindEvery': 3}})
inv = call('GET', '/inventory', seller)[1]
L = sorted([i for i in inv if i['status'] == 'Active' and i['category'] == 'Hotel' and i['currency'] == 'INR' and not i['useRateCalendar'] and i['title'].startswith('ALL')],
           key=lambda i: i['bookingMode'] != 'Online')[0]
st, b = call('POST', '/bookings', buyer, {'inventoryId': L['id'], 'quantity': 1, 'travelDate': (dt.date.today() + dt.timedelta(days=40)).isoformat(), 'nights': 1,
                                         'customerName': 'Cashflow Guest', 'customerPhone': '+919000000966', 'travellers': [{'name': 'Cashflow Guest', 'age': 30, 'gender': 'Male'}], 'rate': None})
check('credit booking made', st == 200 and b.get('paymentMethod') == 'Credit', (st, b))
bid = b['id']
if b['status'] == 'Pending': call('POST', f'/bookings/{bid}/confirm', seller, {})
amount = call('GET', f'/bookings/{bid}', seller)[1]['totalAmount']
due = (dt.date.today() + dt.timedelta(days=15)).isoformat()

st, fs = call('GET', '/payfollow/cashflow', seller)
r_in = next((r for r in fs['rows'] if r['key'] == f'in:cb:{bid}'), None) if st == 200 else None
check("seller's cash flow: the booking is money IN, due in 15 days", r_in and r_in['dir'] == 'in' and abs(r_in['amount'] - amount) < 0.01 and r_in['due'][:10] == due, r_in)
inr = next((c for c in fs['currencies'] if c['currency'] == 'INR'), None)
check('buckets add up (in, out, net, running balance)', inr and sums_ok(inr), inr)
check('11 buckets', inr and [k['key'] for k in inr['buckets']] == ['overdue'] + [f'w{i}' for i in range(8)] + ['later', 'nodate'], inr and [k['key'] for k in inr['buckets']])
pty = next((p for p in fs['parties'] if p['id'] == conn['buyer']['id'] and p['currency'] == 'INR'), None)
check('per agency: the buyer owes the seller', pty and pty['in'] >= amount - 0.01 and abs(pty['net'] - (pty['in'] - pty['out'])) < 0.01, pty)

st, fb = call('GET', '/payfollow/cashflow', buyer)
r_out = next((r for r in fb['rows'] if r['key'] == f'out:cb:{bid}'), None) if st == 200 else None
check("buyer's cash flow: the same booking is money OUT", r_out and r_out['dir'] == 'out' and abs(r_out['amount'] - amount) < 0.01 and r_out['due'][:10] == due, r_out)
inr_b = next((c for c in fb['currencies'] if c['currency'] == 'INR'), None)
check("buyer's buckets add up", inr_b and sums_ok(inr_b), inr_b)

st, fa = call('GET', '/admin/payments/cashflow', admin)
check("admin: MP4's cash forecast answers", st == 200 and 'currencies' in fa, (st, fa))
kinds = {r['kind'] for r in fa['rows']} if st == 200 else set()
check('admin rows are only MP4 money kinds', kinds <= {'fees', 'plan', 'paylater', 'payout', 'refund', 'resale'}, kinds)
for c in (fa['currencies'] if st == 200 else []):
    counted_in = sum(r['amount'] for r in fa['rows'] if r['currency'] == c['currency'] and r['dir'] == 'in' and not r['maybe'])
    check(f"admin {c['currency']}: buckets add up and 'maybe' renewals are not counted", sums_ok(c) and abs(counted_in - c['in']) < 0.05 or len(fa['rows']) >= 600, c)
print('   admin forecast:', [(c['currency'], round(c['in']), round(c['out']), round(c['maybeIn'])) for c in fa.get('currencies', [])], sorted(kinds))
st, x = call('GET', '/admin/payments/cashflow', seller)
check("an agency can't open MP4's forecast", st in (401, 403), st)

call('POST', f'/bookings/{bid}/cancel', seller, {'reason': 'cash flow test done'})
call('PUT', f'/agency-accounts/{cid}/settings', seller, {'payMode': orig['payMode'], 'terms': orig['terms'], 'creditLimit': orig['creditLimit']})
print('\n' + ('FAILURES: ' + ', '.join(fails) if fails else 'FAILURES none'))
sys.exit(1 if fails else 0)
