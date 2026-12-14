"""Booking dates: a date the buyer chooses can't be in the past or outside the listing's dates (date-wise rates check their own dates).
Run on fresh demo data: python tests/api/datecheck.py
"""
import json, sys, urllib.request as u, urllib.error
from datetime import date, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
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


buyer = call('POST', '/auth/login', b={'identifier': 'buyer@eventgaruda.com', 'password': 'Demo@1234'})[1]['token']
items = call('GET', '/marketplace?pageSize=100', buyer)[1]['items']
# a listing with a date range and no date-wise rates: Coastal's Goa package (offline request)
pkg = next(i for i in items if i['title'].startswith('Goa Beach Escape'))
full = call('GET', f"/marketplace/{pkg['id']}", buyer)[1]
start, end = full['startDate'][:10], (full.get('endDate') or full['startDate'])[:10]
def book(d): return call('POST', '/bookings', buyer, {'inventoryId': pkg['id'], 'quantity': 1, 'travelDate': d, 'customerName': 'Test', 'customerPhone': '9000000060', 'notes': None,
                                                      'payDirect': True, 'travellers': [{'name': 'Test Person', 'age': 30, 'gender': 'Male'}], 'rate': None})
st, r = book((date.today() - timedelta(days=5)).isoformat())
check('a past travel date is refused', st == 400 and 'past' in r['message'], (st, r))
after = (date.fromisoformat(end) + timedelta(days=3)).isoformat()
st, r = book(after)
check("a date after the listing's end is refused, with the bookable dates", st == 400 and 'Choose a date between' in r['message'], (st, r))
ok_day = max(date.fromisoformat(start), date.today() + timedelta(days=1)).isoformat()
if ok_day <= end:
    st, r = book(ok_day)
    check('a date inside the listing dates is accepted', st == 200, (st, r))
st, r = book(None)
check('no date chosen: the listing date is used as before', st == 200, (st, r))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
