"""Per-date and per-fare-bucket PNR + buying cost, minus steps, profit and break-even (owner, 25 Nov 2026: "is minus allowed ... buying amount
where ... date wise and fare type wise PNR ... then only P&L will calculate and break even").
A series flight: Promo 5 seats −500 (cost 15,000), Saver 20 +0 (PNR SAV1, cost 17,000), Value 20 +1,500 (PNR VAL1, cost 18,000); date A
gives Saver its own PNR SAVA and cost 16,000. Sales record the PNR(s) and cost (seller only); Performance shows cost, profit and break-even
per date. Run on a normally started API with sample data: python tests/api/datecostcheck.py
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
body.update({'selectedAgentIds': [], 'useRateCalendar': True, 'bookingMode': 'Online', 'title': 'TEST - BLR → SIN series | costs and PNR by date', 'totalQuantity': 0, 'netPrice': 0, 'purchaseCost': None,
             'fareBuckets': [{'id': '', 'name': 'Promo', 'seats': 5, 'price': -500, 'pnr': None, 'cost': 15000},
                             {'id': '', 'name': 'Saver', 'seats': 20, 'price': 0, 'pnr': 'SAV1', 'cost': 17000},
                             {'id': '', 'name': 'Value', 'seats': 20, 'price': 1500, 'pnr': 'VAL1', 'cost': 18000}]})
st, inv = call('POST', '/inventory', seller, body)
bk = {b['name']: b for b in (inv or {}).get('fareBuckets') or []}
check('minus step allowed: Promo −500 sorted first, buying cost kept per bucket', st in (200, 201) and [b['name'] for b in inv['fareBuckets']] == ['Promo', 'Saver', 'Value']
      and bk['Promo']['price'] == -500 and bk['Saver']['cost'] == 17000, (st, inv if st not in (200, 201) else inv['fareBuckets']))
today = dt.date.today(); A = today + dt.timedelta(days=30); Bd = today + dt.timedelta(days=37); C = today + dt.timedelta(days=44)
D = lambda d: d.isoformat()
call('POST', f"/inventory/{inv['id']}/rates/bulk", seller, {'from': D(A), 'to': D(A), 'weekdays': None, 'netPrice': 20000, 'quantity': None, 'closed': False,
                                                             'buckets': [{'id': bk['Saver']['id'], 'pnr': 'sava', 'cost': 16000}]})
call('POST', f"/inventory/{inv['id']}/rates/bulk", seller, {'from': D(Bd), 'to': D(Bd), 'weekdays': None, 'netPrice': 24000, 'quantity': None, 'closed': False})
call('POST', f"/inventory/{inv['id']}/rates/bulk", seller, {'from': D(C), 'to': D(C), 'weekdays': None, 'netPrice': 400, 'quantity': None, 'closed': False})
rates = {x['date'][:10]: x for x in call('GET', f"/inventory/{inv['id']}/rates?from={D(A)}&to={D(C)}", seller)[1]}
ra = rates.get(D(A), {})
check("date A keeps Saver's own PNR SAVA and cost 16,000; date B has none (defaults)", any(b['id'] == bk['Saver']['id'] and b['pnr'] == 'SAVA' and b['cost'] == 16000 for b in ra.get('buckets') or [])
      and not rates.get(D(Bd), {}).get('buckets'), (ra.get('buckets'), rates.get(D(Bd), {}).get('buckets')))

def own_quote(day, qty):
    st, q = call('POST', '/marketplace/quote', seller, {'inventoryId': inv['id'], 'quantity': qty, 'travelDate': D(day), 'nights': 1})
    return q if st == 200 else (st, q)
q = own_quote(A, 1)
check('date A, first seat = Promo: 20,000 − 500 = 19,500', isinstance(q, dict) and q['unitPrice'] == 19500, q)
q = own_quote(C, 1)
check('a minus step that would make a seat 0 or less is refused', isinstance(q, tuple) and q[0] == 400, q)

def book(t, day, qty):
    return call('POST', '/bookings', t, {'inventoryId': inv['id'], 'quantity': qty, 'travelDate': D(day), 'travellers': [{'name': f'Pax {k + 1}'} for k in range(qty)],
                                         'customerName': 'Pax 1', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False})
st, b1 = book(seller, A, 7)
check('7 seats on date A: PNR SAVA (2 Saver seats; Promo has none), cost 5 × 15,000 + 2 × 16,000 = 107,000', st == 200 and 'SAVA' in (b1.get('supplierPnr') or '') and b1.get('costAmount') == 107000,
      (st, b1.get('supplierPnr') if isinstance(b1, dict) else b1, b1.get('costAmount') if isinstance(b1, dict) else None))
st, b2 = book(buyer, Bd, 3)
check('handshake buyer books 3 on date B: confirmed', st == 200 and b2['status'] == 'Confirmed', (st, b2))
check("the buyer never sees the seller's PNR or cost", b2.get('supplierPnr') is None and b2.get('costAmount') is None, (b2.get('supplierPnr'), b2.get('costAmount')))
seller_view = call('GET', f"/bookings/{b2['id']}", seller)[1]
check('the seller sees cost 3 × 15,000 = 45,000 on that sale', seller_view.get('costAmount') == 45000, seller_view.get('costAmount'))

st, perf = call('GET', f"/inventory/{inv['id']}/performance", seller)
dates = {x['date'][:10]: x for x in (perf or {}).get('dates') or []}
cost_a = 5 * 15000 + 20 * 16000 + 20 * 18000
cost_b = 5 * 15000 + 20 * 17000 + 20 * 18000
pa, pb = dates.get(D(A), {}), dates.get(D(Bd), {})
check(f'performance: date A cost {cost_a:,} (its own Saver cost), date B {cost_b:,} (defaults)', pa.get('cost') == cost_a and pb.get('cost') == cost_b, (pa.get('cost'), pb.get('cost')))
check('per date: sold, revenue, profit = revenue − cost, break-even seats', pa.get('sold') == 7 and pa.get('revenue') == b1['totalAmount'] and pa.get('profit') == b1['totalAmount'] - cost_a
      and pa.get('breakEvenUnits') and pb.get('sold') == 3 and pb.get('breakEvenUnits'), (pa, pb))
check('total cost = all dates added up', perf.get('totalCost') == sum(x.get('cost') or 0 for x in dates.values()), (perf.get('totalCost'), [x.get('cost') for x in dates.values()]))

# A date-wise hotel without buckets: a buying cost per date
coastal = login('coastal@demo.m4t')
hotel = next(i for i in call('GET', '/inventory', coastal)[1] if i.get('useRateCalendar') and i['category'] == 'Hotel')
H = today + dt.timedelta(days=12)
st, r = call('POST', f"/inventory/{hotel['id']}/rates/bulk", coastal, {'from': D(H), 'to': D(H), 'weekdays': None, 'netPrice': 9000, 'quantity': 10, 'closed': False, 'purchaseCost': 6000})
hr = {x['date'][:10]: x for x in call('GET', f"/inventory/{hotel['id']}/rates?from={D(H)}&to={D(H)}", coastal)[1]}
check('hotel: buying cost per date saved (6,000)', hr.get(D(H), {}).get('purchaseCost') == 6000, hr)
st, hb = call('POST', '/bookings', coastal, {'inventoryId': hotel['id'], 'quantity': 2, 'travelDate': D(H), 'nights': 1, 'travellers': [{'name': 'Guest'}], 'customerName': 'Guest', 'customerPhone': '+91 90000 00002', 'notes': None})
check('hotel: 2 rooms that night cost 12,000', st == 200 and hb.get('costAmount') == 12000, (st, hb.get('costAmount') if isinstance(hb, dict) else hb))
st, r = call('POST', f"/inventory/{hotel['id']}/rates/bulk", coastal, {'from': D(H), 'to': D(H), 'weekdays': None, 'netPrice': None, 'quantity': None, 'closed': None, 'clearCosts': True})
hr = {x['date'][:10]: x for x in call('GET', f"/inventory/{hotel['id']}/rates?from={D(H)}&to={D(H)}", coastal)[1]}
check('"Clear for these dates" goes back to the listing default', st == 200 and hr.get(D(H), {}).get('purchaseCost') is None, (st, hr))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
