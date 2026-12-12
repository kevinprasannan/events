"""Flight search: agent / portal / public views, grouping, return and multi-city, booking, airline API requests. Run on fresh demo data."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
from datetime import datetime, timedelta, timezone
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=30) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

today = datetime.now(timezone.utc).date()
d20 = (today + timedelta(days=20)).isoformat(); d27 = (today + timedelta(days=27)).isoformat()
buyer = login('buyer@demo.m4t'); getaways = login('getaways@demo.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
def q(trip, legs, a=1, c=0, i=0, cabin='Economy'):
    return {'tripType': trip, 'legs': [{'from': f, 'to': t, 'date': d} for f, t, d in legs], 'adults': a, 'children': c, 'infants': i, 'cabin': cabin}
def flight(res, fn, leg=0):
    return next((f for f in res['legs'][leg]['flights'] if (f['out']['flightNumber'] or '').replace(' ', '') == fn.replace(' ', '')), None)

st, o = call('GET', '/flights/options')
check('options are public', st == 200 and o['enabled'] and o['maxPassengers'] >= 1, o)

# ---- agent one-way ----
st, r = call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DXB', d20)]))
check('agent one-way search', st == 200 and len(r['legs']) == 1 and len(r['legs'][0]['flights']) >= 3, r)
ek = flight(r, 'EK511')
check('same flight from 2 sellers is grouped', ek and len([x for x in ek['offers'] if x['source'] == 'Seller']) == 2, ek)
prices = [x['price'] for x in ek['offers']] if ek else []
check('sellers sorted cheapest first', prices == sorted(prices), prices)
sky_offer = next((x for x in ek['offers'] if x['sellerName'] == 'Skyline Air Consolidators'), None) if ek else None
check('handshake supplier fare is Online (instant, credit shown)', sky_offer and sky_offer['instant'] and sky_offer['creditAvailable'] is not None, sky_offer)
check('non-handshake seller fare is a request', ek and any(x['sellerName'] == 'Coastal Holidays' and x['how'] == 'Request' for x in ek['offers']), ek and ek['offers'])
check('flight details: times, duration, aircraft', ek and ek['out']['depart'] == '04:15' and ek['out']['durationMin'] == 230 and ek['out']['code'] == 'EK', ek and ek['out'])
check('airline API (simulated) offers included', any(x['source'] == 'Api' for f in r['legs'][0]['flights'] for x in f['offers']))
check('private PNR never exposed', 'Group PNR' not in json.dumps(r))
st, r2 = call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DXB', d20)], a=2, c=1, i=1))
ek2 = flight(r2, 'EK511')
check('price per seat x seats (infant on lap)', ek2 and all(abs(x['total'] - x['price'] * 3) < 0.01 for x in ek2['offers']), ek2 and ek2['offers'][0])
st, rb = call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DXB', d20)], cabin='Business'))
check('cabin filter: no economy seller fares for Business', st == 200 and not any(x['source'] == 'Seller' for f in rb['legs'][0]['flights'] for x in f['offers']))

# ---- validation ----
check('past date rejected', call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DXB', (today - timedelta(days=1)).isoformat())]))[0] == 400)
check('same airports rejected', call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DEL', d20)]))[0] == 400)
check('infants > adults rejected', call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DXB', d20)], a=1, i=2))[0] == 400)
check('too many passengers rejected', call('POST', '/flights/search', buyer, q('OneWay', [('DEL', 'DXB', d20)], a=10))[0] == 400)
check('return date before onward rejected', call('POST', '/flights/search', buyer, q('Return', [('DEL', 'DXB', d27), ('DXB', 'DEL', d20)]))[0] == 400)

# ---- return ----
st, rr = call('POST', '/flights/search', buyer, q('Return', [('DEL', 'DXB', d20), ('DXB', 'DEL', d27)]))
check('return: onward + return lists', st == 200 and len(rr['legs']) == 2 and flight(rr, 'EK512', 1) is not None, rr.get('legs') if isinstance(rr, dict) else rr)
rt = next((f for f in rr['roundTrips'] if f['out']['flightNumber'] == '6E 1461'), None)
check('return: round-trip fare with both flights', rt and rt['back'] and rt['back']['flightNumber'] == '6E 1462' and rt['back']['depart'] == '09:55', rr['roundTrips'])
check('round-trip fare not repeated in one-way lists', flight(rr, '6E1461', 0) is None or all(x['source'] == 'Api' for x in flight(rr, '6E1461', 0)['offers']))
st, s0 = call('GET', '/admin/flights/settings', admin)
call('PUT', '/admin/flights/settings', admin, {**s0, 'roundTripFares': False})
st, rr2 = call('POST', '/flights/search', buyer, q('Return', [('DEL', 'DXB', d20), ('DXB', 'DEL', d27)]))
check('admin switches off round-trip fares', st == 200 and rr2['roundTrips'] == [] and len(rr2['legs']) == 2)
call('PUT', '/admin/flights/settings', admin, {**s0, 'separateLegs': False})
st, rr3 = call('POST', '/flights/search', buyer, q('Return', [('DEL', 'DXB', d20), ('DXB', 'DEL', d27)]))
check('admin switches off separate legs', st == 200 and rr3['legs'] == [] and len(rr3['roundTrips']) >= 1)
call('PUT', '/admin/flights/settings', admin, {**s0, 'multiCity': False})
check('admin switches off multi-city', call('POST', '/flights/search', buyer, q('MultiCity', [('DEL', 'DXB', d20), ('DXB', 'DEL', d27)]))[0] == 400)
call('PUT', '/admin/flights/settings', admin, s0)
st, mc = call('POST', '/flights/search', buyer, q('MultiCity', [('DEL', 'DXB', d20), ('DXB', 'DEL', d27), ('BOM', 'SIN', (today + timedelta(days=35)).isoformat())]))
check('multi-city: 3 legs', st == 200 and len(mc['legs']) == 3 and flight(mc, 'SQ423', 2) is not None, mc)

# ---- booking ----
out = sky_offer; back = flight(rr, 'EK512', 1)['offers'][0]
base = {'adults': 2, 'children': 0, 'infants': 0, 'customerName': 'Ravi Kumar', 'customerPhone': '9000000001', 'notes': 'Window seats', 'payOnCredit': True}
st, r = call('POST', '/flights/book', buyer, {**base, 'legs': [{'offerId': out['offerId'], 'date': d20}], 'travellers': [{'name': 'Ravi Kumar'}]})
check('every passenger name required', st == 400 and 'every passenger' in r['message'], r)
pax = [{'name': 'Ravi Kumar', 'age': 40, 'gender': 'Male', 'documentNumber': 'P1234567'}, {'name': 'Asha Kumar', 'age': 38, 'gender': 'Female', 'documentNumber': 'P7654321'}]
st, res = call('POST', '/flights/book', buyer, {**base, 'legs': [{'offerId': out['offerId'], 'date': d20}, {'offerId': back['offerId'], 'date': d27}], 'travellers': pax})
check('onward + return booked on handshake credit (instant)', st == 200 and len(res) == 2 and all(x['kind'] == 'booking' and x['status'] == 'Confirmed' for x in res), res)
st, trips = call('GET', '/bookings?scope=trips', buyer)
items = trips['items'] if isinstance(trips, dict) and 'items' in trips else trips
check('bookings appear in My Trips with 2 seats', any(b['reference'] == res[0]['reference'] and b['quantity'] == 2 for b in items), str(items)[:300])
coastal_offer = next(x for x in ek['offers'] if x['sellerName'] == 'Coastal Holidays')
st, res2 = call('POST', '/flights/book', buyer, {**base, 'adults': 1, 'legs': [{'offerId': coastal_offer['offerId'], 'date': d20}], 'travellers': pax[:1]})
check('non-handshake seller: booking request (seller contacts buyer)', st == 200 and res2[0]['kind'] == 'booking' and res2[0]['status'] != 'Confirmed', res2)

api_offer = next(x for f in r2['legs'][0]['flights'] for x in f['offers'] if x['source'] == 'Api')
st, res3 = call('POST', '/flights/book', buyer, {**base, 'adults': 1, 'legs': [{'offerId': api_offer['offerId'], 'date': d20}], 'travellers': pax[:1]})
check('airline API fare becomes a fare request', st == 200 and res3[0]['kind'] == 'enquiry' and res3[0]['reference'].startswith('FLQ'), res3)
st, r = call('POST', '/flights/book', buyer, {**base, 'adults': 1, 'legs': [{'offerId': api_offer['offerId'][:-6] + 'AAAAAA', 'date': d20}], 'travellers': pax[:1]})
check('tampered API fare rejected', st == 400, r)
st, reqs = call('GET', '/admin/flights/requests', admin)
fr = next((x for x in reqs if x['reference'] == res3[0]['reference']), None)
check('admin sees the fare request with agent contact', fr and fr['agent']['agencyName'] and fr['agentPhone'] and fr['travellers'][0]['name'] == 'Ravi Kumar', fr)
st, _ = call('POST', f"/admin/flights/requests/{fr['id']}", admin, {'status': 'Booked', 'note': 'PNR ABC123'})
st, mine = call('GET', '/flights/requests', buyer)
check('agent sees request booked with admin note', any(x['reference'] == fr['reference'] and x['status'] == 'Booked' and 'ABC123' in (x['adminNote'] or '') for x in mine), mine)

# ---- other markets ----
st, ru = call('POST', '/flights/search', getaways, q('OneWay', [('DEL', 'DXB', d20)]))
eku = flight(ru, 'EK511')
check('US agent sees the US resale in USD', eku and any(x['currency'] == 'USD' and x['sellerName'] == 'Liberty Travel Desk' for x in eku['offers']), eku)

# ---- public ----
st, pub = call('POST', '/public/flights/search', None, q('OneWay', [('DEL', 'DXB', d20)]))
ekp = flight(pub, 'EK511')
check('public search: open prices, sellers hidden, cannot book', st == 200 and ekp and ekp['offers'][0]['price'] and all(x['sellerName'] is None or x['source'] == 'Api' for x in ekp['offers']) and not pub['canBook'], pub if st != 200 else ekp)
call('PUT', '/admin/flights/settings', admin, {**s0, 'publicMode': 'LoginToSee'})
st, pub2 = call('POST', '/public/flights/search', None, q('OneWay', [('DEL', 'DXB', d20)]))
check('public "login to see": no prices', st == 200 and pub2['pricesHidden'] and all(x['price'] is None for f in pub2['legs'][0]['flights'] for x in f['offers']))
call('PUT', '/admin/flights/settings', admin, {**s0, 'publicMode': 'Off'})
check('public off -> login required', call('POST', '/public/flights/search', None, q('OneWay', [('DEL', 'DXB', d20)]))[0] == 401)
call('PUT', '/admin/flights/settings', admin, s0)

# ---- portal ----
st, ps = call('POST', '/sites/wanderlust/flights/search', None, q('OneWay', [('DEL', 'DXB', d20)]))
ekw = flight(ps, 'EK511') if st == 200 else None
check('portal: supplier fare shown under the portal brand', ekw and len(ekw['offers']) == 1 and ekw['offers'][0]['sellerName'] is None and ekw['offers'][0]['inventoryId'], ps if st != 200 else ekw)
check('portal: no airline-API fares and no non-supplier sellers', st == 200 and not any(x['source'] == 'Api' for f in ps['legs'][0]['flights'] for x in f['offers']) and flight(ps, 'AI995') is None)
check('portal price includes the portal markup', ekw and ekw['offers'][0]['price'] > 18900, (ekw and ekw['offers'][0]['price'],))

# ---- admin ----
st, r = call('PUT', '/admin/flights/settings', admin, {**s0, 'apiMode': 'Custom', 'apiUrl': ''})
check('custom API needs an address', st == 400, r)
st, t = call('POST', '/admin/flights/test', admin, {'from': 'DEL', 'to': 'BOM', 'date': d20})
check('admin API test (simulated)', st == 200 and t['count'] == 3, t)
check('agents cannot open admin settings', call('GET', '/admin/flights/settings', buyer)[0] == 403)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
