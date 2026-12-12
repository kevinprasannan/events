"""Payments follow-up → Forecast (owner, 3 Dec 2026: "payment prediction when i get"). Seller Test Agency - Premium Plus API, buyer Test Agency - Basic.
  - payment terms "pay within 15 days of booking" + a credit booking = the seller's forecast expects it 15 days from today (basis due date),
    in the right week, listed under the agency; the buyer's "To pay" forecast shows the same amount;
  - a promise date on the account moves it (basis promise);
  - weeks: overdue, this week … 8 weeks, later, no date; totals add up.
Run on a normally started API with sample data: python tests/api/forecastcheck.py   (cancels its booking, puts the terms back)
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

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')
conn = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['buyer']['agencyName'] == 'Test Agency - Basic' and c['status'] == 'Accepted')
cid = conn['id']
orig = call('GET', f'/agency-accounts/{cid}', seller)[1]
st, x = call('PUT', f'/agency-accounts/{cid}/settings', seller, {'payMode': 'Credit', 'creditLimit': orig['creditLimit'],
    'terms': {'kind': 'Booking', 'days': 15, 'from': 'Booked', 'cycle': 'Monthly', 'stopWhenOverdue': False, 'remind': False, 'remindBefore': 2, 'remindEvery': 3}})
check('terms: pay within 15 days of booking', st == 200, (st, x))

inv = call('GET', '/inventory', seller)[1]
L = sorted([i for i in inv if i['status'] == 'Active' and i['category'] == 'Hotel' and i['currency'] == 'INR' and not i['useRateCalendar'] and i['title'].startswith('ALL')],
           key=lambda i: i['bookingMode'] != 'Online')[0]
day = (dt.date.today() + dt.timedelta(days=40))
if L.get('endDate') and day.isoformat() > L['endDate'][:10]: day = dt.date.fromisoformat(L['endDate'][:10])
st, b = call('POST', '/bookings', buyer, {'inventoryId': L['id'], 'quantity': 1, 'travelDate': day.isoformat(), 'nights': 1, 'customerName': 'Forecast Guest',
                                         'customerPhone': '+919000000964', 'travellers': [{'name': 'Forecast Guest', 'age': 30, 'gender': 'Male'}], 'rate': None})
check('credit booking made', st == 200 and b.get('paymentMethod') == 'Credit', (st, b))
bid = b['id']
if b['status'] == 'Pending': call('POST', f'/bookings/{bid}/confirm', seller, {})
amount = call('GET', f'/bookings/{bid}', seller)[1]['totalAmount']

st, f = call('GET', '/payfollow/forecast?role=collect', seller)
row = next((r for r in f['rows'] if r['key'] == f'cb:{bid}'), None) if st == 200 else None
due = (dt.date.today() + dt.timedelta(days=15)).isoformat()
check('seller forecast has the booking, due in 15 days', row and row['due'][:10] == due and abs(row['amount'] - amount) < 0.01, row)
check('expected = due (or moved by the habit)', row and row['basis'] in ('due', 'habit') and row['expected'] >= row['due'][:10] if row else False, row)
inr = next((c for c in f['currencies'] if c['currency'] == 'INR'), None)
check('11 buckets: overdue, 8 weeks, later, no date', inr and [k['key'] for k in inr['buckets']] == ['overdue'] + [f'w{i}' for i in range(8)] + ['later', 'nodate'], inr and [k['key'] for k in inr['buckets']])
check('bucket amounts add up to the total', inr and abs(sum(k['amount'] for k in inr['buckets']) - inr['total']) < 0.05, inr)
check('the row sits in its week', row and next(k for k in inr['buckets'] if k['key'] == row['bucket'])['count'] >= 1, row)
ag = next((a for a in f['agencies'] if a['id'] == conn['buyer']['id'] and a['currency'] == 'INR'), None)
check('listed under the agency with its payment habit', ag and ag['amount'] >= amount - 0.01 and 'habitDays' in ag, ag)

st, fb = call('GET', '/payfollow/forecast?role=pay', buyer)
rb = next((r for r in fb['rows'] if r['key'] == f'cb:{bid}'), None) if st == 200 else None
check("buyer's To pay forecast shows the same amount and due date", rb and abs(rb['amount'] - amount) < 0.01 and rb['due'][:10] == due, rb)

promise = (dt.date.today() + dt.timedelta(days=20)).isoformat()
st, x = call('POST', '/payfollow/notes', seller, {'key': f'c:{cid}', 'text': 'Will pay on the 20th (forecast test)', 'promiseDate': promise})
st, f = call('GET', '/payfollow/forecast?role=collect', seller)
row = next((r for r in f['rows'] if r['key'] == f'cb:{bid}'), None)
check('a promise date moves the expected date', row and row['basis'] == 'promise' and row['expected'][:10] == promise, row)

# Put back
call('POST', f'/bookings/{bid}/cancel', seller, {'reason': 'forecast test done'})
call('PUT', f'/agency-accounts/{cid}/settings', seller, {'payMode': orig['payMode'], 'terms': orig['terms'], 'creditLimit': orig['creditLimit']})
print('\n' + ('FAILURES: ' + ', '.join(fails) if fails else 'FAILURES none'))
sys.exit(1 if fails else 0)
