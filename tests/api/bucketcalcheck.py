"""Fare buckets with date-wise rates (owner, 25 Nov 2026: "fare buckets (seats at different prices), can we apply date-wise rate?"; chose
date fare + step): a series flight with 50 seats per date as 20 Saver (+0), 20 Value (+1,500), 10 Flex (+3,000); each date has its own
fare; seats sell cheapest bucket first per date, a booking across two buckets is priced seat by seat; other dates are untouched.
Run on a normally started API with sample data: python tests/api/bucketcalcheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=40) as res:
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
src = next(i for i in call('GET', '/inventory', seller)[1] if 'SQ 511' in i['title'])
full = call('GET', f"/inventory/{src['id']}", seller)[1]
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
body = {k: full[k] for k in KEYS}
body.update({'selectedAgentIds': [], 'useRateCalendar': True, 'bookingMode': 'Online', 'title': 'TEST - BLR → SIN series | SQ 511 buckets by date', 'totalQuantity': 0, 'netPrice': 0,
             'fareBuckets': [{'id': '', 'name': 'Saver', 'seats': 20, 'price': 0, 'pnr': 'GRPSQ1'}, {'id': '', 'name': 'Value', 'seats': 20, 'price': 1500, 'pnr': 'GRPSQ2'},
                             {'id': '', 'name': 'Flex', 'seats': 10, 'price': 3000, 'pnr': None}]})
st, inv = call('POST', '/inventory', seller, body)
check('calendar flight with 3 fare buckets saved (steps +0 / +1,500 / +3,000)', st in (200, 201) and inv['useRateCalendar'] and [b['price'] for b in inv['fareBuckets']] == [0, 1500, 3000], (st, inv if st not in (200, 201) else inv.get('fareBuckets')))
today = dt.date.today(); A = today + dt.timedelta(days=20); Bd = today + dt.timedelta(days=27)
D = lambda d: d.isoformat()
st, r = call('POST', f"/inventory/{inv['id']}/rates/bulk", seller, {'from': D(A), 'to': D(A), 'weekdays': None, 'netPrice': 20000, 'quantity': None, 'closed': False})
st2, r2 = call('POST', f"/inventory/{inv['id']}/rates/bulk", seller, {'from': D(Bd), 'to': D(Bd), 'weekdays': None, 'netPrice': 24000, 'quantity': 7, 'closed': False})
rates = {x['date'][:10]: x for x in call('GET', f"/inventory/{inv['id']}/rates?from={D(A)}&to={D(Bd)}", seller)[1]}
check('two dates priced (20,000 and 24,000); a price alone opens a date; both get the buckets\' 50 seats', rates.get(D(A), {}).get('totalQuantity') == 50 and rates.get(D(Bd), {}).get('totalQuantity') == 50
      and rates[D(A)]['netPrice'] == 20000 and rates[D(Bd)]['netPrice'] == 24000, [(k, v['netPrice'], v['totalQuantity']) for k, v in rates.items()])

def own_quote(day, qty):
    st, q = call('POST', '/marketplace/quote', seller, {'inventoryId': inv['id'], 'quantity': qty, 'travelDate': D(day), 'nights': 1})
    return q if st == 200 else (st, q)
q = own_quote(A, 1)
check('date A, 1 seat: the date fare (Saver) 20,000', isinstance(q, dict) and q['unitPrice'] == 20000, q)
q = own_quote(A, 22)
check('date A, 22 seats: 20 Saver + 2 Value priced seat by seat', isinstance(q, dict) and abs(q['total'] - (20 * 20000 + 2 * 21500)) < 1 and 'Saver' in (q.get('details') or '') and 'Value' in (q.get('details') or ''), q)

def book(t, day, qty, pay_direct=False):
    return call('POST', '/bookings', t, {'inventoryId': inv['id'], 'quantity': qty, 'travelDate': D(day), 'travellers': [{'name': f'Pax {k + 1}'} for k in range(qty)],
                                         'customerName': 'Pax 1', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': pay_direct})
st, b = book(seller, A, 19)
check('19 seats sold on date A (own stock)', st == 200 and b['status'] == 'Confirmed', (st, b))
q = own_quote(A, 2)
check('date A now: 1 Saver left + 1 Value = (20,000 + 21,500) / 2', isinstance(q, dict) and abs(q['total'] - 41500) < 1, q)
q = own_quote(Bd, 1)
check('date B untouched: still its own Saver fare 24,000', isinstance(q, dict) and q['unitPrice'] == 24000, q)

st, hb = book(buyer, A, 2)
check('handshake buyer books 2 on date A: confirmed on credit, fare shows the bucket split', st == 200 and hb['status'] == 'Confirmed' and 'Saver' in (hb.get('serviceDetails') or '') and 'Value' in (hb.get('serviceDetails') or ''), (st, hb.get('serviceDetails') if isinstance(hb, dict) else hb))
st, fr = call('POST', '/flights/search', buyer, {'tripType': 'OneWay', 'legs': [{'from': 'BLR', 'to': 'SIN', 'date': D(A)}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': None})
o = next((o for f in fr['legs'][0]['flights'] for o in f['offers'] if o['offerId'] == f"inv:{inv['id']}"), None)
st, fb = call('POST', '/flights/search', buyer, {'tripType': 'OneWay', 'legs': [{'from': 'BLR', 'to': 'SIN', 'date': D(Bd)}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': None})
ob = next((o for f in fb['legs'][0]['flights'] for o in f['offers'] if o['offerId'] == f"inv:{inv['id']}"), None)
check('flight search: date A now at the Value fare, date B at its Saver fare (24,000 + markup)', o and ob and o['price'] > 21500 and ob['price'] > 24000 and o['price'] < ob['price'], (o and o['price'], ob and ob['price']))
rates = {x['date'][:10]: x for x in call('GET', f"/inventory/{inv['id']}/rates?from={D(A)}&to={D(Bd)}", seller)[1]}
check('seats: date A 29 left of 50, date B 50', rates[D(A)]['availableQuantity'] == 29 and rates[D(Bd)]['availableQuantity'] == 50, [(k, v['availableQuantity']) for k, v in rates.items()])
st, mine = call('GET', f"/marketplace/{inv['id']}", buyer)
check("buyers never see the bucket PNRs", 'GRPSQ' not in json.dumps(mine), 'PNR visible')

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
