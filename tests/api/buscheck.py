"""Buses: seat map listings, rich bus search (times, points, seats left, seat-type prices), picking exact seats per date, ladies seats,
seats held / released, boarding and dropping points on the booking, seller layout edits and validation, public search.
Run on fresh demo data with simulated payments: python tests/api/buscheck.py
"""
import datetime as dt, json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    hd = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read()
            return res.status, (json.loads(body) if body and 'json' in res.headers.get('Content-Type', '') else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def near(a, b): return a is not None and abs(a - b) < 0.02
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


buyer = login('buyer@demo.m4t'); coastal = login('coastal@demo.m4t'); globe = login('globe@demo.m4t')
day = (dt.date.today() + dt.timedelta(days=3)).isoformat()
day2 = (dt.date.today() + dt.timedelta(days=4)).isoformat()

# ---------- Search ----------
st, opts = call('GET', '/search/options?category=Bus', buyer)
check('bus routes offered (Bengaluru -> Goa with dates)', st == 200 and any(r['from'] == 'Bengaluru' and r['to'] == 'Goa' and r['dates'] for r in opts['routes']), opts)
st, res = call('POST', '/search/buses', buyer, {'from': 'Bengaluru', 'to': 'Goa', 'date': day, 'seats': 2})
buses = res['buses'] if st == 200 else []
volvo = next((b for b in buses if 'Volvo 9600' in b['title']), None)
mixed = next((b for b in buses if 'Seater / Sleeper' in b['title']), None)
nonac = next((b for b in buses if 'Non-AC' in b['title']), None)
check('three operators found, sorted by departure', volvo and mixed and nonac and [b['departureTime'] for b in buses] == sorted(b['departureTime'] for b in buses), [(b['title'], b['departureTime']) for b in buses])
check('Volvo: AC sleeper, 20:30 -> 07:30 (+1), 11h, 36 seats left, seat map', volvo and volvo['ac'] and volvo['sleeper'] and volvo['departureTime'] == '20:30' and volvo['arrivalTime'] == '07:30'
      and volvo['duration'] == '11h 00m' and volvo['seatsLeft'] == 36 and volvo['hasSeatMap'] and volvo['dropping'][-1]['dayOffset'] == 1, volvo)
check('Non-AC seater flagged correctly', nonac and not nonac['ac'] and nonac['seater'] and not nonac['sleeper'], nonac)
check('cheapest seat at the buyer price (upper sleeper 1450 x 1.08)', volvo and near(volvo['fromPrice'], 1566), volvo and volvo['fromPrice'])
types = {t['type']: t for t in volvo['seatTypes']} if volvo else {}
check('seat-type prices: lower 1650 x 1.08, upper 1450 x 1.08', near(types.get('lower sleeper', {}).get('price'), 1782) and near(types.get('upper sleeper', {}).get('price'), 1566), types)
check('boarding / dropping points, amenities, cancellation slabs', volvo and len(volvo['boarding']) == 4 and volvo['boarding'][0]['name'].startswith('Majestic') and 'CCTV' in volvo['amenities'] and volvo['cancellation'][0]['refundPercent'] == 90, volvo and volvo['boarding'])
check('agents see supplier trust on buses', volvo and volvo.get('trust') is not None, None)
st, pub = call('POST', '/public/search/buses', None, {'from': 'Bengaluru', 'to': 'Goa', 'date': day, 'seats': 1})
check('public bus search answers', st in (200, 401) and (st == 401 or len(pub['buses']) >= 3), (st, pub if st != 200 else len(pub['buses'])))

# ---------- Seat map ----------
vid = volvo['inventoryId']
st, item = call('GET', f'/marketplace/{vid}', buyer)
bus = item['bus'] if st == 200 else None
check('listing carries the seat map with buyer prices', bus and len(bus['seats']) == 36 and bus['decks'] == 2 and any(s['id'] == 'L1' and s['ladies'] for s in bus['seats']), bus and len(bus['seats']))
l2 = next(s for s in bus['seats'] if s['id'] == 'L2'); u5 = next(s for s in bus['seats'] if s['id'] == 'U5')
check('seat prices on the map', near(l2['price'], 1782) and near(u5['price'], 1566), (l2, u5))
st, tk = call('GET', f'/marketplace/{vid}/bus-seats?date={day}', buyer)
check('no seats taken yet', st == 200 and tk['taken'] == [] and tk['free'] == 36, tk)

# ---------- Booking ----------
def req(seats, people, board='b1', drop='d2', d=day):
    return {'inventoryId': vid, 'quantity': len(seats), 'travelDate': d, 'customerName': 'Arjun', 'customerPhone': '9000000010', 'notes': None, 'payDirect': True,
            'travellers': [{'name': n, 'age': 30, 'gender': g, 'documentNumber': None} for n, g in people],
            'rate': {'optionId': 'bus', 'guided': False, 'extras': [], 'bus': {'seats': seats, 'boardingId': board, 'droppingId': drop}}}
st, q = call('POST', '/marketplace/quote', buyer, {'inventoryId': vid, 'quantity': 2, 'travelDate': day, 'nights': None, 'rate': req(['L2', 'U5'], [])['rate']})
check('quote: lower + upper sleeper = 1782 + 1566', st == 200 and near(q['total'], 3348), q)
st, r = call('POST', '/bookings', buyer, {**req(['L2', 'U5'], [('Arjun', 'Male'), ('Meena', 'Female')]), 'rate': None})
check('booking without seats refused', st == 400 and 'seat' in r['message'].lower(), r)
st, r = call('POST', '/bookings', buyer, req(['L2', 'U5'], [('Arjun', 'Male'), ('Meena', 'Female')], board=None))
check('boarding point required', st == 400 and 'boarding' in r['message'].lower(), r)
st, r = call('POST', '/bookings', buyer, req(['L2', 'U5'], [('Arjun', 'Male')]))
check('one traveller per seat', st == 400 and 'each seat' in r['message'], r)
st, r = call('POST', '/bookings', buyer, req(['L1'], [('Arjun', 'Male')]))
check('ladies seat refused for a man', st == 400 and 'ladies' in r['message'], r)
st, bk = call('POST', '/bookings', buyer, req(['L2', 'U5'], [('Arjun', 'Male'), ('Meena', 'Female')]))
sd = (bk.get('serviceDetails') or '') if st == 200 else ''
check('booking placed with the seats', st == 200 and bk['seats'] == 'L2,U5' and near(bk['totalAmount'], 3348) and bk['travelDate'].startswith(day), bk)
check('booking shows seats, boarding and dropping', 'L2 (lower sleeper)' in sd and 'U5 (upper sleeper)' in sd and 'Boarding: Majestic' in sd and 'Dropping: Panjim' in sd and '+1 day' in sd, sd)
st, tk = call('GET', f'/marketplace/{vid}/bus-seats?date={day}', buyer)
check('seats now taken on that date; U5 marked booked by a woman', set(tk['taken']) == {'L2', 'U5'} and tk['female'] == ['U5'] and tk['free'] == 34, tk)
check('other dates unaffected', call('GET', f'/marketplace/{vid}/bus-seats?date={day2}', buyer)[1]['free'] == 36, None)
st, r = call('POST', '/bookings', globe, req(['L2'], [('Ravi', 'Male')]))
check('the same seat cannot be booked twice', st == 400 and 'just booked' in r['message'], r)
st, r = call('POST', '/bookings', globe, req(['L1'], [('Asha', 'Female')]))
check('ladies seat for a woman works', st == 200 and r['seats'] == 'L1', r)
lady = r
st, res2 = call('POST', '/search/buses', buyer, {'from': 'Bengaluru', 'to': 'Goa', 'date': day, 'seats': 1})
check('search shows the seats left on that date (33)', next(b for b in res2['buses'] if b['inventoryId'] == vid)['seatsLeft'] == 33, None)
st, r = call('POST', f"/bookings/{lady['id']}/cancel", globe, {'note': None})
check('cancelled booking frees its seat', st == 200 and 'L1' not in call('GET', f'/marketplace/{vid}/bus-seats?date={day}', buyer)[1]['taken'], r)

# ---------- Seller: layout edits and validation ----------
st, inv = call('GET', f'/inventory/{vid}', coastal)
keys = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels', 'useRateCalendar')
base = {k: inv[k] for k in keys}; base['selectedAgentIds'] = []
bi = inv['bus']
check('seller gets the layout with own prices', bi and bi['lowerSleeperPrice'] == 1650 and len(bi['seats']) == 36, bi and bi['lowerSleeperPrice'])
blocked = {**bi, 'seats': [{**s, 'blocked': True} if s['id'] == 'U18' else s for s in bi['seats']]}
st, r = call('PUT', f'/inventory/{vid}', coastal, {**base, 'bus': blocked})
check('seller blocks a seat', st == 200 and any(s['id'] == 'U18' and s['blocked'] for s in r['bus']['seats']), r if st != 200 else None)
st, r = call('POST', '/bookings', globe, req(['U18'], [('Ravi', 'Male')]))
check('blocked seat cannot be booked', st == 400 and 'not for sale' in r['message'], r)
st, r = call('PUT', f'/inventory/{vid}', coastal, {**base, 'bus': {**bi, 'boarding': []}})
check('layout without a boarding point refused', st == 400 and 'boarding' in r['message'].lower(), r)
st, r = call('PUT', f'/inventory/{vid}', coastal, {**base, 'bus': {**bi, 'seats': bi['seats'] + [{**bi['seats'][0]}]}})
check('duplicate seat refused', st == 400 and 'twice' in r['message'], r)
st, r = call('PUT', f'/inventory/{vid}', coastal, {**base, 'bus': {**bi, 'boarding': [{**bi['boarding'][0], 'time': '25:99'}]}})
check('bad time refused', st == 400 and 'HH:mm' in r['message'], r)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
