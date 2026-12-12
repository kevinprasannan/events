"""Places and Ola / Uber style transfers: the shared place list, distance (free estimate), price by km on car rate cards (demo Goa cabs),
transfer requests when no route matches: "Get quotes" (suppliers in the city send a price, the buyer books one) and "First to accept"
(suggested price from the admin km rates, first supplier wins), city checks, cancel, admin settings.
Run on fresh demo data: python tests/api/kmtransfercheck.py
"""
import json, sys, urllib.request as u, urllib.error
from datetime import datetime, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


admin, globe, coastal, skyline, buyer = login('admin@marketplace4travel.com', 'Admin@1234'), login('globe@demo.m4t'), login('coastal@demo.m4t'), login('skyline@demo.m4t'), login('buyer@demo.m4t')
at = (datetime.now() + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0).isoformat()
back = (datetime.now() + timedelta(days=6)).replace(hour=18, minute=0, second=0, microsecond=0).isoformat()

st, pl = call('GET', '/places')
goa = next((c for c in pl['countries'] if c['name'] == 'India'), {})
check('place list: countries, states, cities and points', st == 200 and any(s['name'] == 'Goa' for s in goa.get('states', [])) and any(p['code'] == 'GOX' for p in pl['points']) and any(p['name'] == 'Calangute' and p['kind'] == 'Area' for p in pl['points']), st)

q = {'from': 'Goa Mopa Airport (GOX)', 'to': 'Calangute', 'pickupAt': at, 'adults': 2, 'children': 0, 'infants': 0, 'bags': 2, 'return': False}
st, res = call('POST', '/search/transfers', globe, q)
d = res.get('distance') or {}
check('distance estimate from the place list (Mopa -> Calangute about 30 km)', st == 200 and d.get('source') == 'Estimate' and 25 <= d.get('km', 0) <= 40, d)
km_offers = [o for o in res.get('offers', []) if o['optionId'] == 'km']
check('Goa cabs priced per km show up (sedan, its SUV and Tempo Traveller, and the SUV cab)', len(km_offers) == 4, [(o['title'], o.get('vehicleId')) for o in res.get('offers', [])])
sedan = next(o for o in km_offers if 'Sedan' in o['title'] and not o.get('vehicleId'))
expected_seller = max(400, 150 + 16 * (int(-(-d['km'] // 1)) - 4))
check('sedan price = base 150 + 16/km after 4 km (min 400), plus the open-price markup', sedan['total'] >= expected_seller, (sedan['total'], expected_seller))
st, res2 = call('POST', '/search/transfers', globe, {**q, 'return': True, 'returnAt': back})
sedan_r = next(o for o in res2['offers'] if o['optionId'] == 'km' and 'Sedan' in o['title'] and not o.get('vehicleId'))
check('return = twice the one-way fare', abs(sedan_r['total'] - 2 * sedan['total']) <= 2, (sedan_r['total'], sedan['total']))
st, res3 = call('POST', '/search/transfers', globe, {**q, 'pickupAt': (datetime.now() + timedelta(days=3)).replace(hour=23, minute=0, second=0, microsecond=0).isoformat()})
sedan_n = next(o for o in res3['offers'] if o['optionId'] == 'km' and 'Sedan' in o['title'] and not o.get('vehicleId'))
check('night pickup adds the 25% night surcharge', sedan_n['total'] > sedan['total'] and sedan_n['nightSurcharge'], (sedan_n['total'], sedan['total']))
st, pub = call('POST', '/public/search/transfers', None, q)
check('public visitors see the per-km cabs too', st == 200 and any(o['optionId'] == 'km' for o in pub['offers']), st)

# Vehicle choices on one listing (sedan up to 4, SUV up to 6, Tempo Traveller up to 15)
tt = next((o for o in km_offers if o.get('vehicleId') == 'tt'), None)
check('the Tempo Traveller on the sedan listing has its own per-km price', tt and tt['seats'] == 15 and tt['total'] > sedan['total'] and tt['inventoryId'] == sedan['inventoryId'], tt)
st, big = call('POST', '/search/transfers', globe, {**q, 'adults': 12, 'bags': 8})
bk_ = {(o['inventoryId'], o.get('vehicleId')): o for o in big['offers'] if o['optionId'] == 'km'}
check('a group of 12: one Tempo Traveller, or several smaller cars', bk_.get((sedan['inventoryId'], 'tt'), {}).get('vehicles') == 1 and bk_.get((sedan['inventoryId'], None), {}).get('vehicles', 0) >= 3, [(k, o['vehicles']) for k, o in bk_.items()])
vtrip = {'return': False, 'pickupAt': at, 'flightNumber': None, 'adults': 12, 'children': 0, 'infants': 0, 'bags': 8, 'pickupAddress': None, 'dropAddress': None, 'returnAt': None, 'returnFlightNumber': None, 'reverse': False, 'from': q['from'], 'to': q['to']}
st, qv = call('POST', '/marketplace/quote', globe, {'inventoryId': sedan['inventoryId'], 'quantity': 1, 'travelDate': at[:10], 'rate': {'optionId': 'km', 'trip': vtrip, 'vehicleId': 'tt'}})
check('quote with the Tempo Traveller = its own fare, one vehicle', st == 200 and abs(qv['total'] - bk_[(sedan['inventoryId'], 'tt')]['total']) <= 1, (st, qv))
st, qx = call('POST', '/bookings', globe, {'inventoryId': sedan['inventoryId'], 'quantity': 1, 'travelDate': at[:10], 'travellers': [{'name': 'A'}], 'customerName': 'A', 'customerPhone': '9000000001', 'payDirect': True,
                                           'rate': {'optionId': 'km', 'trip': vtrip, 'vehicleId': None}})
check('booking 12 people in one sedan is refused', st == 400 and 'vehicles' in qx['message'], (st, qx))

# Book a per-km cab: the server works out the km, the buyer can't send its own
trip = {'return': False, 'pickupAt': at, 'flightNumber': '6E 123', 'adults': 2, 'children': 0, 'infants': 0, 'bags': 2, 'pickupAddress': 'Arrivals', 'dropAddress': 'Hotel Sea Breeze, Calangute',
        'returnAt': None, 'returnFlightNumber': None, 'reverse': False, 'from': q['from'], 'to': q['to'], 'km': 1}
st, qt = call('POST', '/marketplace/quote', globe, {'inventoryId': sedan['inventoryId'], 'quantity': 1, 'travelDate': at[:10], 'rate': {'optionId': 'km', 'trip': trip}})
check('quote uses the server distance, not the km the buyer sent', st == 200 and abs(qt['total'] - sedan['total']) <= 1, (st, qt))
st, bk = call('POST', '/bookings', globe, {'inventoryId': sedan['inventoryId'], 'quantity': 1, 'travelDate': at[:10], 'travellers': [{'name': 'Asha'}], 'customerName': 'Asha', 'customerPhone': '9000000001',
                                           'payDirect': True, 'rate': {'optionId': 'km', 'trip': trip}})
check('per-km cab booked, journey in the booking', st in (200, 201) and 'Calangute' in (bk.get('serviceDetails') or '') and 'km' in (bk.get('serviceDetails') or ''), (st, bk if st >= 400 else bk.get('serviceDetails')))

# No supplier in Mumbai: transfer request, get quotes
st, res = call('POST', '/search/transfers', globe, {**q, 'from': 'Mumbai Airport T2 (BOM)', 'to': 'Colaba'})
check('no route in Mumbai: no offers, request offered', st == 200 and not res['offers'] and res['canRequest'], res.get('message'))
st, est = call('GET', '/transfer-requests/estimate?from=Goa%20Mopa%20Airport%20(GOX)&to=Calangute&pax=2', globe)
check('estimate: distance and a suggested price per vehicle type', st == 200 and est['distance']['km'] > 20 and all(r['price'] for r in est['rates']), est)

req = {'from': 'Goa Mopa Airport (GOX)', 'to': 'Baga', 'pickupAt': at, 'adults': 3, 'children': 0, 'infants': 0, 'bags': 3, 'return': False, 'returnAt': None, 'mode': 'Quotes',
       'vehicleType': 'SUV', 'pickupAddress': 'Arrivals gate 2', 'dropAddress': 'Baga beach road', 'flightNumber': 'AI 683', 'notes': 'Child seat please'}
st, r1 = call('POST', '/transfer-requests', globe, req)
check('request for quotes sent, Goa suppliers alerted', st == 200 and r1['status'] == 'Open' and r1['suppliersAlerted'] >= 1 and r1['km'], (st, r1))
st, inc = call('GET', '/transfer-requests/incoming', coastal)
check('Coastal (Goa cabs) sees the request', st == 200 and any(x['id'] == r1['id'] for x in inc), st)
st, inc2 = call('GET', '/transfer-requests/incoming', skyline)
check('a supplier without cars in Goa does not', st == 200 and not any(x['id'] == r1['id'] for x in inc2), [x['id'] for x in inc2])
st, cars = call('GET', f"/transfer-requests/my-cars?request={r1['id']}", coastal)
suv = next(c for c in cars if 'SUV' in c['title'])
check("supplier's cars with the per-km price for this trip", st == 200 and suv['kmPrice'], cars)
st, x = call('POST', f"/transfer-requests/{r1['id']}/quote", skyline, {'inventoryId': suv['id'], 'price': 900, 'note': 'x'})
check('another supplier cannot quote with a car that is not theirs / outside its cities', st in (400, 403), (st, x))
st, x = call('POST', f"/transfer-requests/{r1['id']}/quote", coastal, {'inventoryId': suv['id'], 'price': 1250, 'note': 'Innova, child seat included'})
check('Coastal sends its price', st == 200 and x['myQuote']['price'] == 1250, (st, x))
st, x = call('POST', f"/transfer-requests/{r1['id']}/accept", coastal, {'inventoryId': suv['id']})
check('"accept the offered price" is only for first-to-accept requests', st == 400, st)
st, mine = call('GET', '/transfer-requests/mine', globe)
mr = next(x for x in mine if x['id'] == r1['id'])
check('the buyer sees the quote with the supplier name', len(mr['quotes']) == 1 and mr['quotes'][0]['supplier'].startswith('Coastal'), mr['quotes'])
st, done = call('POST', f"/transfer-requests/{r1['id']}/quotes/{mr['quotes'][0]['id']}/accept", globe)
check('buyer accepts: booked', st == 200 and done['status'] == 'Booked' and done['bookingReference'], (st, done))
st, trips = call('GET', '/bookings?scope=trips', globe)
items = trips['items'] if isinstance(trips, dict) else trips
b2 = next((b for b in items if b['reference'] == done.get('bookingReference')), None)
check('a normal booking at the agreed price, with the journey', b2 and abs(b2['totalAmount'] - 1250) < 0.01 and 'Baga' in (b2.get('serviceDetails') or ''), b2 and (b2['totalAmount'], b2.get('serviceDetails')))
st, x = call('POST', f"/transfer-requests/{r1['id']}/quote", coastal, {'inventoryId': suv['id'], 'price': 1100})
check('no more quotes once booked', st == 400, st)

# First to accept
st, r2 = call('POST', '/transfer-requests', globe, {**req, 'mode': 'FirstAccept', 'to': 'Anjuna', 'vehicleType': 'Sedan'})
check('first-to-accept request with a suggested price', st == 200 and r2['mode'] == 'FirstAccept' and r2['suggestedPrice'] and r2['suggestedPrice'] > 0, (st, r2))
sed = next(c for c in cars if 'Sedan' in c['title'])
st, x = call('POST', f"/transfer-requests/{r2['id']}/accept", coastal, {'inventoryId': sed['id']})
check('the first supplier to accept gets the booking at the offered price', st == 200 and x['status'] == 'Booked' and x['bookingReference'], (st, x))
st, x2 = call('POST', f"/transfer-requests/{r2['id']}/accept", coastal, {'inventoryId': sed['id']})
check('a second accept is refused', st == 400, st)
st, r3 = call('POST', '/transfer-requests', globe, {**req, 'mode': 'FirstAccept', 'from': 'Somewhere unknown', 'to': 'Nowhere'})
check('first-to-accept needs a known distance', st == 400, (st, r3))

st, r4 = call('POST', '/transfer-requests', globe, {**req, 'to': 'Candolim'})
st, x = call('POST', f"/transfer-requests/{r4['id']}/cancel", globe)
check('buyer cancels an open request', st == 200 and next(y for y in call('GET', '/transfer-requests/mine', globe)[1] if y['id'] == r4['id'])['status'] == 'Cancelled', st)
st, x = call('POST', '/transfer-requests', globe, {**req, 'pickupAt': (datetime.now() + timedelta(minutes=20)).isoformat()})
check('pickup needs the minimum notice', st == 400, (st, x))

st, s = call('GET', '/admin/transfers/settings', admin)
check('admin transfer settings (estimate by default, suggested km rates)', st == 200 and s['distanceMode'] == 'Estimate' and len(s['suggestRates']) >= 3, s)
st, x = call('PUT', '/admin/transfers/settings', admin, {**s, 'distanceMode': 'Google', 'googleKey': None})
check('Google Maps needs a key', st == 400, (st, x))
st, x = call('GET', '/admin/transfers/settings', buyer)
check('only admin sees the transfer settings', st == 403, st)
st, x = call('PUT', '/admin/transfers/settings', admin, {**s, 'requests': False, 'googleKey': None})
st2, x2 = call('POST', '/transfer-requests', globe, req)
check('admin can switch requests off', st == 200 and st2 == 404, (st, st2))
call('PUT', '/admin/transfers/settings', admin, {**s, 'googleKey': None})
st, reqs = call('GET', '/admin/transfers/requests', admin)
check('admin sees all transfer requests', st == 200 and len(reqs) >= 3 and reqs[0]['buyer'], st)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
