"""Connecting flights (owner, 26 Nov 2026: "build the connection section; need stops, at least 2 connections"): up to 3 connections each way
on an airline listing (attribute legs / returnLegs), layovers and the whole journey worked out from each airport's time zone, stops set from
the legs, broken journeys refused; flight search shows the legs (via airports, layovers), the booking carries the journey; non-stop listings
and supplier-API fares unchanged. Run on an API with sample data on (SampleData__Auto=true: the all-products seller's connecting flights).
Another port: set M4T_API=http://127.0.0.1:5098/api."""
import json, os, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('M4T_API', 'http://127.0.0.1:5082/api')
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
legs_of = lambda a, k='legs': json.loads(a[k]) if a.get(k) else None

start = (datetime.date.today() + datetime.timedelta(days=40)).isoformat()
end = (datetime.date.today() + datetime.timedelta(days=47)).isoformat()
def leg(fn, fr, to, dep, arr, **x): return {'flightNumber': fn, 'from': fr, 'to': to, 'departTime': dep, 'arriveTime': arr, **x}
one = [leg('EK 517', 'New Delhi (DEL)', 'Dubai (DXB)', '23:00', '01:15'), leg('ek354', 'Dubai (DXB)', 'Singapore (SIN)', '03:30', '14:50', aircraft='Airbus A380')]
base = {'category': 'Airline', 'title': 'Test connecting DEL SIN via DXB', 'origin': 'New Delhi (DEL)', 'destination': 'Singapore (SIN)', 'startDate': start, 'endDate': start,
        'totalQuantity': 10, 'unit': 'seat', 'currency': 'INR', 'netPrice': 23000, 'visibility': 'Marketplace', 'bookingMode': 'Online', 'status': 'Active',
        'attributes': {'airline': 'Emirates', 'flightNumber': 'EK 517', 'departureTime': '23:00', 'arrivalTime': '14:50', 'cabinClass': 'Economy', 'tripType': 'One way',
                       'stops': 'Non-stop', 'legs': json.dumps(one)},
        'images': [], 'selectedAgentIds': [], 'allMarkets': True, 'markets': [], 'handshakeMarkupType': 'Percent', 'handshakeMarkup': 5}

# ---- Live check (the form) ----
st, j = call('POST', '/flight-master/journey', seller, {'origin': 'New Delhi (DEL)', 'destination': 'Singapore (SIN)', 'date': start, 'flightNumber': 'EK 517',
    'departureTime': '23:00', 'arrivalTime': '14:50', 'legs': one})
check('journey check: layover 2h 15m in Dubai, 13h 20m, arrives +1, 1 stop', st == 200 and not j['errors'] and j['legs'][1]['layoverMin'] == 135 and j['minutes'] == 800
      and j['arrivalDayOffset'] == 1 and j['stops'] == '1 stop' and 'Layover 2h 15m in Dubai (DXB)' in j['notes'], j)
check('journey check needs a login', call('POST', '/flight-master/journey', None, {'legs': one})[0] == 401)

# ---- 1 connection ----
st, inv = call('POST', '/inventory', seller, base)
check('saved with 1 connection', st == 201, inv)
a = inv['attributes'] if st == 201 else {}
L = legs_of(a) or []
check('stops set automatically (1 stop) from the legs, not the typed "Non-stop"', a.get('stops') == '1 stop', a.get('stops'))
check('whole journey: 13h 20m, arrival day +1', a.get('duration') == '13h 20m' and a.get('arrivalDayOffset') == '+1', (a.get('duration'), a.get('arrivalDayOffset')))
check('legs stored: airports as "City (CODE)", flight number tidied, airline from the code, layover 135 min, leg times',
      len(L) == 2 and L[1]['from'] == 'Dubai (DXB)' and L[1]['flightNumber'] == 'EK 354' and L[1]['airline'] == 'Emirates' and L[1]['layoverMin'] == 135
      and L[0]['durationMin'] == 225 and L[1]['durationMin'] == 440 and L[0]['arriveDay'] == 1 and L[1]['departDay'] == 1 and L[1]['aircraft'] == 'Airbus A380', L)

# ---- 2 connections ----
two = [leg('AI 905', 'Chennai (MAA)', 'Dubai (DXB)', '04:10', '07:00'), leg('QR 1001', 'Dubai (DXB)', 'Doha (DOH)', '09:00', '09:15'), leg('QR 7', 'Doha (DOH)', 'London (LHR)', '11:00', '15:30')]
st, inv2 = call('POST', '/inventory', seller, {**base, 'title': 'Test two connections MAA LHR', 'origin': 'Chennai (MAA)', 'destination': 'London (LHR)',
    'attributes': {**base['attributes'], 'flightNumber': 'AI 905', 'departureTime': '04:10', 'arrivalTime': '15:30', 'legs': json.dumps(two)}})
a2 = inv2['attributes'] if st == 201 else {}
L2 = legs_of(a2) or []
check('2 connections: 2 stops, layovers 2h 00m (DXB) and 1h 45m (DOH)', st == 201 and a2.get('stops') == '2 stops' and [x['layoverMin'] for x in L2[1:]] == [120, 105], (st, inv2 if st != 201 else (a2.get('stops'), L2)))
check('2 connections: the whole journey in GMT terms (MAA 04:10 → LHR 15:30 = 16h 50m, same day)', a2.get('duration') == '16h 50m' and a2.get('arrivalDayOffset') == '0', (a2.get('duration'), a2.get('arrivalDayOffset')))

# ---- Round trip with a return connection ----
ret = [leg('TG 404', 'Singapore (SIN)', 'Bangkok (BKK)', '08:00', '09:25'), leg('TG 323', 'Bangkok (BKK)', 'New Delhi (DEL)', '11:30', '14:35')]
st, inv3 = call('POST', '/inventory', seller, {**base, 'title': 'Test round trip return via BKK', 'endDate': end,
    'attributes': {**base['attributes'], 'flightNumber': 'SQ 403', 'departureTime': '22:10', 'arrivalTime': '06:20', 'legs': '', 'tripType': 'Round trip',
                   'returnFlightNumber': 'TG 404', 'returnDepartureTime': '08:00', 'returnArrivalTime': '14:35', 'returnLegs': json.dumps(ret)}})
a3 = inv3['attributes'] if st == 201 else {}
R = legs_of(a3, 'returnLegs') or []
check('round trip: outbound non-stop, return 1 stop via BKK (layover 2h 05m), return 9h 05m, airline from TG', st == 201 and not a3.get('legs') and a3.get('stops') == 'Non-stop' and a3.get('returnStops') == '1 stop'
      and len(R) == 2 and R[1]['layoverMin'] == 125 and a3.get('returnDuration') == '9h 05m' and R[0]['airline'] == 'Thai Airways', (st, inv3 if st != 201 else (a3.get('stops'), a3.get('returnStops'), a3.get('returnDuration'), R)))
st, x = call('POST', '/inventory', seller, {**base, 'title': 'Test one way drops return legs', 'attributes': {**base['attributes'], 'returnLegs': json.dumps(ret)}})
check('one way: return connections dropped', st == 201 and not x['attributes'].get('returnLegs'), x if st != 201 else x['attributes'].get('returnLegs'))

# ---- Refused ----
def refused(name, legs, want, **attrs):
    st, r = call('POST', '/inventory', seller, {**base, 'title': 'Test refused ' + name, 'attributes': {**base['attributes'], **attrs, 'legs': json.dumps(legs)}})
    check(f'refused: {name}', st == 400 and want in (r or {}).get('message', ''), (st, r if st >= 400 else 'saved'))
refused('layover of 10 minutes', [one[0], {**one[1], 'departTime': '01:25'}], 'under 30 minutes')
refused('layover of 30 hours', [one[0], {**one[1], 'departTime': '07:15', 'departDayOffset': 1}], 'over 24 hours')
refused('broken chain (lands DXB, next leaves DOH)', [one[0], {**one[1], 'from': 'Doha (DOH)'}], 'must leave from Dubai (DXB)')
refused('more than 3 connections', [leg('EK 1', 'New Delhi (DEL)', 'Dubai (DXB)', '01:00', '03:00'), leg('EK 2', 'Dubai (DXB)', 'Doha (DOH)', '05:00', '05:10'),
        leg('QR 3', 'Doha (DOH)', 'Muscat (MCT)', '07:00', '09:00'), leg('WY 4', 'Muscat (MCT)', 'Bangkok (BKK)', '11:00', '19:00'), leg('TG 5', 'Bangkok (BKK)', 'Singapore (SIN)', '21:00', '23:59')], 'Up to 3 connections')
refused('unknown via airport', [{**one[0], 'to': 'Nowhere'}, {**one[1], 'from': 'Nowhere'}], 'via airport from the list')
refused('connection without a flight number', [one[0], {**one[1], 'flightNumber': ''}], 'flight number')
refused('connection without times', [one[0], {**one[1], 'departTime': ''}], 'departure time')

# ---- Non-stop listing unchanged ----
nonstop = next(i for i in call('GET', '/inventory', seller)[1] if i['title'].startswith('ALL - DEL → DXB'))
check('older non-stop listing: no legs, still Non-stop', not nonstop['attributes'].get('legs') and nonstop['attributes'].get('stops') == 'Non-stop', nonstop['attributes'])

# ---- Flight search ----
def q(fr, to, d): return {'tripType': 'OneWay', 'legs': [{'from': fr, 'to': to, 'date': d}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy'}
st, r = call('POST', '/flights/search', buyer, q('DEL', 'SIN', start))
fl = [f for f in (r['legs'][0]['flights'] if st == 200 else []) if f['out'].get('legs')]
mine = next((f for f in fl if f['out']['flightNumber'] == 'EK 517'), None)
check('search DEL → SIN finds the connecting flight with its legs (via DXB, layover 135)', mine is not None and mine['out']['stops'] == '1 stop'
      and [l['from'] for l in mine['out']['legs']][1] == 'Dubai (DXB)' and mine['out']['legs'][1]['layoverMin'] == 135 and mine['out']['durationMin'] == 800 and mine['out']['arrivalDayOffset'] == 1, (st, r if st != 200 else [f['out'] for f in r['legs'][0]['flights']][:3]))
sample = next((f for f in fl if f['out']['flightNumber'] == 'EK 511'), None)
d22 = (datetime.date.today() + datetime.timedelta(days=22)).isoformat()
st, r22 = call('POST', '/flights/search', buyer, q('DEL', 'SIN', d22))
sample = next((f for f in (r22['legs'][0]['flights'] if st == 200 else []) if f['out']['flightNumber'] == 'EK 511'), None)
check('sample data: "ALL - DEL → SIN via DXB" (EK 511 + EK 354, 2h 15m in Dubai)', sample is not None and sample['out']['legs'][1]['flightNumber'] == 'EK 354' and sample['out']['legs'][1]['layoverMin'] == 135,
      [f['out']['flightNumber'] for f in r22['legs'][0]['flights']] if st == 200 else r22)
d30 = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
st, r30 = call('POST', '/flights/search', buyer, q('BOM', 'JFK', d30))
two_s = next((f for f in (r30['legs'][0]['flights'] if st == 200 else []) if f['out'].get('legs')), None)
check('sample data: BOM → JFK via DXB and LHR = 2 stops, 3 flights', two_s is not None and two_s['out']['stops'] == '2 stops' and len(two_s['out']['legs']) == 3
      and [l['from'][-4:-1] for l in two_s['out']['legs'][1:]] == ['DXB', 'LHR'], two_s['out'] if two_s else r30)
st, pr = call('POST', '/public/flights/search', None, q('DEL', 'SIN', start))
check('public search shows the legs too', st == 200 and any(f['out'].get('legs') for f in pr['legs'][0]['flights']), (st, pr if st != 200 else None))
st, rt = call('POST', '/flights/search', buyer, {'tripType': 'Return', 'legs': [{'from': 'DEL', 'to': 'SIN', 'date': start}, {'from': 'SIN', 'to': 'DEL', 'date': end}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy'})
rtf = next((f for f in (rt.get('roundTrips') or [] if st == 200 else []) if f['back'] and f['back'].get('legs')), None)
check('round-trip fare: return segment with its legs (via BKK) and 1 stop', rtf is not None and rtf['back']['stops'] == '1 stop' and rtf['out']['stops'] == 'Non-stop' and rtf['back']['legs'][1]['from'] == 'Bangkok (BKK)', rt if st != 200 else [f['back'] for f in rt.get('roundTrips', [])][:2])

# ---- Lookup finds a flight that is a connection ----
st, lk = call('GET', '/flight-master/lookup?no=EK354&from=DXB', seller)
check('Fill: EK 354 found as a connection of an earlier listing (DXB, its own times)', st == 200 and lk and lk['origin'] == 'Dubai (DXB)' and lk['departureTime'] in ('03:30', '08:50'), lk)

# ---- Booking carries the journey ----
if mine:
    off = mine['offers'][0]
    st, res = call('POST', '/flights/book', buyer, {'legs': [{'offerId': off['offerId'], 'date': start}], 'adults': 1, 'children': 0, 'infants': 0,
        'travellers': [{'name': 'Ravi Kumar', 'age': 40}], 'customerName': 'Ravi Kumar', 'customerPhone': '+919000000001', 'payOnCredit': True})
    check('booked the connecting flight', st == 200 and res[0]['kind'] == 'booking', res)
    if st == 200:
        bl = call('GET', '/bookings?scope=trips', buyer)[1]
        items = bl['items'] if isinstance(bl, dict) and 'items' in bl else bl
        bk = next(b for b in items if b['reference'] == res[0]['reference'])
        b = call('GET', f"/bookings/{bk['id']}", buyer)[1]
        check('booking details list every leg with the layover', 'Journey: EK 517 DEL 23:00 → DXB 01:15 (+1) | 2h 15m in DXB | EK 354 DXB 03:30 (+1) → SIN 14:50 (+1)' in (b.get('serviceDetails') or ''), b.get('serviceDetails'))
        check('booking journey (both sides): 2 flights, layover 135', len(b.get('journey') or []) == 2 and b['journey'][1]['layoverMin'] == 135
              and len(call('GET', f"/bookings/{bk['id']}", seller)[1].get('journey') or []) == 2, b.get('journey'))
        doc = call('GET', f"/bookings/{bk['id']}/document", buyer)[1]
        check('voucher data carries the legs', doc and legs_of(doc['attributes']) is not None, doc and list(doc.get('attributes', {}).keys()))
nb = next((b for b in (lambda x: x['items'] if isinstance(x, dict) and 'items' in x else x)(call('GET', '/bookings?scope=trips', buyer)[1]) if b['inventoryTitle'].startswith('ALL - DEL → DXB')), None)
check('non-stop bookings: no journey', nb is None or not nb.get('journey'), nb and nb.get('journey'))

# ---- Clean up the test listings ----
for i in call('GET', '/inventory', seller)[1]:
    if i['title'].startswith(('Test connecting', 'Test two connections', 'Test round trip return', 'Test one way drops')):
        call('DELETE', f"/inventory/{i['id']}", seller)

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
