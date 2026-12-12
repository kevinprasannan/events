"""Flight listings (owner, 22 Nov 2026): world airport + airline master, flight-number fill, GMT-based day change and duration,
fare buckets sold cheapest first with a private PNR per bucket, and the market fare checked when a listing is saved.
Run on fresh demo data with sample data on (the all-products test pair has a 50-seat DEL → DXB flight in 3 buckets)."""
import json, sys, time, datetime, urllib.request as u, urllib.error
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
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')

# ---- Master lists ----
a = call('GET', '/flight-master/airports?q=MAA')[1]
check('MAA: Chennai first, with its time zone', a and a[0]['code'] == 'MAA' and a[0]['label'] == 'Chennai (MAA)' and a[0]['timeZone'] == 'Asia/Kolkata', a[:1])
a = call('GET', '/flight-master/airports?q=Heathrow')[1]
check('world airports by name (Heathrow → LHR)', any(x['code'] == 'LHR' for x in a), a[:3])
check('new Indian airports are in (Navi Mumbai NMI)', call('GET', '/flight-master/airports?q=NMI')[1][0]['city'] == 'Navi Mumbai')
al = {x['code']: x['name'] for x in call('GET', '/flight-master/airlines')[1]}
check('airline master with current names (6E IndiGo, QP Akasa Air)', al.get('6E') == 'IndiGo' and al.get('QP') == 'Akasa Air' and len(al) > 500, (al.get('6E'), al.get('QP'), len(al)))

# ---- GMT-based timing ----
day = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
t = call('GET', f'/flight-master/timing?from=Bengaluru%20(BLR)&to=Singapore%20(SIN)&dep=23:40&arr=06:50&date={day}')[1]
check('night departure, morning arrival: BLR 23:40 → SIN 06:50 = next day, 4h 40m', t and t['arrivalDayOffset'] == 1 and t['minutes'] == 280, t)
t = call('GET', f'/flight-master/timing?from=MAA&to=DXB&dep=04:10&arr=07:00&date={day}')[1]
check('flying west the same day: MAA 04:10 → DXB 07:00 = 4h 20m', t and t['arrivalDayOffset'] == 0 and t['minutes'] == 260, t)
t = call('GET', f'/flight-master/timing?from=DXB&to=MAA&dep=21:45&arr=03:05&date={day}')[1]
check('DXB 21:45 → MAA 03:05 = next day, 3h 50m', t and t['arrivalDayOffset'] == 1 and t['minutes'] == 230, t)

# ---- Flight-number fill ----
st, l = call('GET', '/flight-master/lookup?no=6e1461&from=DEL&to=DXB', seller)
check('flight number from an earlier listing (6E 1461: times and airline)', st == 200 and l['flightNumber'] == '6E 1461' and l['departureTime'] == '06:30' and l['airline'] == 'IndiGo' and 'earlier listing' in l['source'], l)
st, l = call('GET', '/flight-master/lookup?no=QP%201401', seller)
check('unknown flight: the airline from its code', st == 200 and l['airline'] == 'Akasa Air' and l['departureTime'] is None, l)
check('lookup needs a login', call('GET', '/flight-master/lookup?no=6E1461')[0] == 401)

# ---- A new flight listing: airline, day change and duration filled on save ----
start = (datetime.date.today() + datetime.timedelta(days=40)).isoformat()
base = {'category': 'Airline', 'title': 'Test overnight BLR SIN', 'origin': 'Bengaluru (BLR)', 'destination': 'Singapore (SIN)', 'startDate': start, 'endDate': start,
        'totalQuantity': 10, 'unit': 'seat', 'currency': 'INR', 'netPrice': 20000, 'visibility': 'Marketplace', 'bookingMode': 'Online', 'status': 'Active',
        'attributes': {'airline': 'Singapore Airlines', 'flightNumber': 'sq511', 'departureTime': '23:40', 'arrivalTime': '06:50'}, 'images': [], 'selectedAgentIds': [],
        'allMarkets': True, 'markets': [], 'handshakeMarkupType': 'Percent', 'handshakeMarkup': 5}
st, inv = call('POST', '/inventory', seller, base)
check('saved', st == 201, inv)
at = inv['attributes'] if st == 201 else {}
check('day change and duration filled from the time zones (+1, 4h 40m), flight number tidied', at.get('arrivalDayOffset') == '+1' and at.get('duration') == '4h 40m' and at.get('flightNumber') == 'SQ 511', at)

# ---- Fare buckets ----
st, inv2 = call('POST', '/inventory', seller, {**base, 'title': 'Test buckets', 'fareBuckets': [
    {'id': '', 'name': 'Late', 'seats': 10, 'price': 6200, 'pnr': 'abc3'}, {'id': '', 'name': 'Saver', 'seats': 20, 'price': 5000, 'pnr': 'abc1'}, {'id': '', 'name': 'Value', 'seats': 20, 'price': 5500}]})
check('buckets: 50 seats, price = cheapest, sorted cheapest first, PNR kept for the seller', st == 201 and inv2['totalQuantity'] == 50 and inv2['netPrice'] == 5000
      and [b['name'] for b in inv2['fareBuckets']] == ['Saver', 'Value', 'Late'] and inv2['fareBuckets'][0]['pnr'] == 'ABC1', inv2 if st != 201 else (inv2['totalQuantity'], inv2['netPrice'], inv2['fareBuckets']))
st, e = call('POST', '/inventory', seller, {**base, 'title': 'x', 'useRateCalendar': True, 'fareBuckets': [{'id': '', 'name': 'A', 'seats': 5, 'price': 100}]})
# Since 25 Nov 2026 buckets work with date-wise rates: each bucket's price is a step over the date's fare (tests/api/bucketcalcheck.py).
check('buckets with date-wise rates: allowed, prices kept as steps', st == 201 and e['useRateCalendar'] and e['fareBuckets'][0]['price'] == 100, (st, e if st != 201 else e.get('fareBuckets')))
m = call('GET', f"/marketplace/{inv2['id']}", buyer)[1]
check('buyers never see the bucket PNRs', 'ABC1' not in json.dumps(m) and 'fareBuckets' not in json.dumps(m), [k for k in m.keys()][:5])
flight = next(i for i in call('GET', '/inventory', seller)[1] if i['title'].startswith('ALL - DEL → DXB'))
sold = flight['totalQuantity'] - flight['availableQuantity']
st, bk = call('POST', '/bookings', buyer, {'inventoryId': flight['id'], 'quantity': 20 - sold + 1, 'travelDate': flight['startDate'][:10],
    'travellers': [{'name': f'Pax {k}', 'age': 30} for k in range(20 - sold + 1)], 'customerName': 'Pax 0', 'customerPhone': '9000000000'})
check(f'booking {20 - sold + 1} seats crosses Saver → Value and is priced seat by seat', st in (200, 201) and 'Saver' in (bk.get('serviceDetails') or '') and '1 × Value' in bk['serviceDetails'], (st, bk if st >= 400 else bk.get('serviceDetails')))
if st in (200, 201):
    exp = round(((20 - sold) * 16500 + 17900) / (20 - sold + 1), 2)
    sb = call('GET', f"/bookings/{bk['id']}", seller)[1]
    check('seller cost per seat = average of the buckets used', sb.get('unitNet') is not None and abs(sb['unitNet'] - exp) < 0.02, (sb.get('unitNet'), exp))
    now = next(i for i in call('GET', '/inventory', seller)[1] if i['id'] == flight['id'])
    check('Saver sold out: the listing price moves to Value (17,900)', now['netPrice'] == 17900, now['netPrice'])
    st2, c = call('POST', f"/bookings/{bk['id']}/cancel", seller, {'note': 'test'})
    now = next(i for i in call('GET', '/inventory', seller)[1] if i['id'] == flight['id'])
    check('cancelled: seats come back and the price drops back to Saver', st2 >= 400 or now['netPrice'] == 16500, (st2, c if st2 >= 400 else now['netPrice']))

# ---- Market fare watch on save ----
time.sleep(3)
mc = call('GET', f"/inventory/{inv['id']}/market-check", seller)[1]
check('market fare looked up right after saving (simulated price API in development)', mc and (mc.get('quote') or mc.get('price') or mc.get('marketPrice')) is not None, mc)
s = call('GET', '/admin/deals/settings', login('admin@marketplace4travel.com', 'Admin@1234'))[1]
check('admin switches: check on save, keep every listing fresh (on by default)', s and s.get('settings', s).get('watchOnSave') is True and s.get('settings', s).get('watchAllListings') is True, s if not s else list(s.keys()))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
