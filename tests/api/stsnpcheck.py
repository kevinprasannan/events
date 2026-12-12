"""STSNP price API: admin stores the login (password encrypted, never returned), MP4 logs in, keeps the token,
logs in again when the search says 401, reads the server-sent-events stream and takes the lowest fare and its airline.
Uses a local fake STSNP server on 127.0.0.1:5097 (Development allows local addresses).
Run on fresh demo data: python tests/api/stsnpcheck.py
"""
import base64, json, sys, threading, time, urllib.request as u, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
state = {'logins': 0, 'token': None, 'searches': [], 'auth': [], 'paths': [], 'hotelSearches': []}


def jwt(exp):
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
    return enc({'alg': 'HS256'}) + '.' + enc({'sub': 'mp4', 'exp': exp}) + '.signature-part'


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_GET(self):
        state['paths'].append(self.path)
        if self.path.startswith('/hotel/api/v1/hotels/autocomplete'):
            if self.headers.get('Authorization') != 'Bearer ' + str(state['token']):
                self.send_response(401); self.end_headers(); return
            q = self.path.split('q=')[1].split('&')[0].lower()
            items = {
                'chennai': [{'displayName': 'Chennai', 'fullLocation': 'Chennai, IN', 'searchType': 'CITY', 'supplierLocationID': '228269', 'latitude': 13.08, 'longitude': 80.27}],
                'taj%20coromandel': [
                    {'displayName': 'Taj Coromandel', 'fullLocation': 'Taj Coromandel, Rishikesh, IN', 'searchType': 'HOTEL', 'masterHotelID': 999, 'latitude': 30.1, 'longitude': 78.3},
                    {'displayName': 'TAJ COROMANDEL', 'fullLocation': 'TAJ COROMANDEL, 37, IN', 'searchType': 'HOTEL', 'masterHotelID': 611, 'latitude': 13.058, 'longitude': 80.247},
                    {'displayName': 'Taj Coromandel Annexe Tower', 'fullLocation': 'Elsewhere, IN', 'searchType': 'HOTEL', 'masterHotelID': 777, 'latitude': 0, 'longitude': 0}],
            }.get(q, [])
            out = json.dumps(items).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(out); return
        self.send_response(404); self.end_headers()

    def do_POST(self):
        state['paths'].append(self.path)
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        if self.path == '/api/auth/login':
            state['loginBody'] = body
            if body.get('username') != 'mp4user' or body.get('password') != 'S3cret"pw':
                self.send_response(401); self.end_headers(); self.wfile.write(b'{"message":"bad login"}'); return
            state['logins'] += 1; state['token'] = jwt(int(time.time()) + 1800)
            out = json.dumps({'success': True, 'data': {'token': state['token']}}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(out); return
        if self.path == '/hotel/api/v1/hotels/search':
            state['hotelSearches'].append(body)
            price = {611: 10730.4, 999: 1500}.get(body.get('masterHotelID'))
            res = [] if price is None else [{'displayName': 'TAJ COROMANDEL', 'masterHotelID': body['masterHotelID'],
                   'cheapestFare': {'supplier': 'TBO', 'price': {'totalFare': price, 'currency': body.get('displayCurrency')}, 'room': {'roomName': 'Luxury King Room', 'mealType': 'Room Only'}}}]
            out = json.dumps({'results': res, 'note': 'Fares from TBO'}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(out); return
        if self.path == '/api/avail/stream':
            state['auth'].append(self.headers.get('Authorization')); state['searches'].append(body)
            if self.headers.get('Authorization') != 'Bearer ' + str(state['token']):
                self.send_response(401); self.end_headers(); return
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            events = [
                {'type': 'progress', 'supplier': 'A', 'done': False},
                {'type': 'results', 'flights': [{'airlineName': 'IndiGo', 'totalFare': 5400}, {'airlineName': 'Air India', 'totalFare': 4999.6}]},
                {'type': 'results', 'results': [{'airline': 'Vistara', 'fare': {'baseFare': 3000, 'totalFare': 6100}}]},
            ]
            if body.get('agent', {}).get('module') == 'REAL':  # STSNP's real format: result.Legs + result.Combinations
                events = [
                    {'supplierCode': '1ANDC', 'result': {'TripType': 'O', 'Legs': [], 'Combinations': []}},
                    {'supplierCode': '1A', 'result': {'TripType': 'O',
                        'Legs': [{'LegId': 'LEG-1', 'PlatingCarrier': 'AI', 'TotalFare': 7363}, {'LegId': 'LEG-2', 'PlatingCarrier': '6E', 'TotalFare': 4810},
                                 {'LegId': 'LEG-3', 'PlatingCarrier': 'EK'}, {'LegId': 'LEG-4', 'PlatingCarrier': 'EK'}],
                        'Combinations': [{'LegIds': ['LEG-1'], 'OutboundLegId': 'LEG-1', 'TotalFare': 7363, 'SellFare': 7363.0, 'ItineraryFingerprint': 'AI2986-202612292245-Economy'},
                                         {'LegIds': ['LEG-2'], 'OutboundLegId': 'LEG-2', 'TotalFare': 4810, 'SellFare': 4810.0, 'ItineraryFingerprint': '6E2131-202612290600-Economy'},
                                         {'LegIds': ['LEG-3'], 'OutboundLegId': 'LEG-3', 'SellFare': 21000.0, 'ItineraryFingerprint': 'EK0511-202612090415-Economy'},
                                         {'LegIds': ['LEG-4'], 'OutboundLegId': 'LEG-4', 'SellFare': 19000.0, 'ItineraryFingerprint': 'EK515-202612091000-Economy'}]}},
                    {'suppliersTried': 3, 'suppliersSucceeded': 2, 'partial': False},
                ]
            for e in events:
                self.wfile.write(b'event: message\ndata: ' + json.dumps(e).encode() + b'\n\n'); self.wfile.flush()
            self.wfile.write(b'data: [DONE]\n\n'); return
        self.send_response(404); self.end_headers()


srv = ThreadingHTTPServer(('127.0.0.1', 5097), Fake)
threading.Thread(target=srv.serve_forever, daemon=True).start()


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


admin = call('POST', '/auth/login', b={'identifier': 'admin@marketplace4travel.com', 'password': 'Admin@1234'})[1]['token']
cfg = {'loginUrl': 'http://127.0.0.1:5097/api/auth/login', 'username': 'mp4user', 'loginBody': None, 'tokenPath': None, 'agentId': None, 'tenantId': 'T1', 'module': 'B2B', 'cabin': 'E'}
req = {'name': 'STSNP', 'kind': 'Stsnp', 'isActive': True, 'apiKey': 'S3cret"pw', 'clearKey': False, 'costPerCall': 0, 'freeCallsPerMonth': 0, 'label': 'STSNP',
       'categories': ['Hotel'], 'urlTemplate': 'http://127.0.0.1:5097/api/avail/stream', 'pricePath': None, 'carrierPath': None, 'linkPath': None, 'authHeader': None, 'stsnp': cfg}

seeded = [p for p in call('GET', '/admin/deals/providers', admin)[1] if p['kind'] == 'Stsnp']
check('STSNP card is there from the start, off until the login is entered', len(seeded) == 1 and not seeded[0]['isActive'] and not seeded[0]['usable'] and seeded[0]['urlTemplate'].endswith('/api/avail/stream'), seeded)
call('DELETE', f"/admin/deals/providers/{seeded[0]['id']}", admin)
st, r = call('POST', '/admin/deals/providers', admin, {**req, 'stsnp': {**cfg, 'username': ''}})
check('user name is required', st == 400, (st, r))
st, r = call('POST', '/admin/deals/providers', admin, {**req, 'apiKey': None})
check('password is required', st == 400, (st, r))
st, r = call('POST', '/admin/deals/providers', admin, {**req, 'stsnp': {**cfg, 'loginBody': '{"user":"x"}'}})
check('a custom login body needs both placeholders', st == 400, (st, r))
st, r = call('POST', '/admin/deals/providers', admin, req)
check('admin adds STSNP', st in (200, 201), (st, r))
prov = next(p for p in call('GET', '/admin/deals/providers', admin)[1] if p['kind'] == 'Stsnp' and (p.get('stsnp') or {}).get('username') == 'mp4user')
raw = json.dumps(prov)
check('saved: usable, flights only, login shown without the password', prov['usable'] and prov['categories'] == ['Airline'] and prov['stsnp']['username'] == 'mp4user'
      and prov['stsnp']['agentId'] == 'web-guest' and 'S3cret' not in raw and prov['apiKeyHint'], prov)

flights = [l for l in call('GET', '/admin/deals/test-listings', admin)[1] if l['category'] == 'Airline']
tested = None
for l in flights:
    st, r = call('POST', f"/admin/deals/providers/{prov['id']}/test", admin, {'inventoryId': l['id']})
    if st == 200: tested = r; break
check('test: lowest fare found across the stream', tested and tested['price'] == 5000 and tested['carrier'] == 'Air India', tested)
check('test: logged in once, token sent as Bearer', state['logins'] == 1 and state['auth'][-1] == 'Bearer ' + state['token'], state['logins'])
s = state['searches'][-1]
check('search body: one-way sector with codes and date, agent / tenant', s['tripType'] == 'O' and len(s['sectors']) == 1 and len(s['sectors'][0]['origin']) == 3
      and s['sectors'][0]['departDate'] and s['agent'] == {'agentId': 'web-guest', 'tenantId': 'T1', 'module': 'B2B'} and s['pax']['adult'] == 1, s)
check('test shows the stream it read', tested and '3 event(s)' in (tested['raw'] or ''), tested and tested['raw'])

call('POST', f"/admin/deals/providers/{prov['id']}/test", admin, {'inventoryId': l['id']})
check('token kept for the next search (no new login)', state['logins'] == 1, state['logins'])
state['token'] = 'rotated-on-the-server-side-xxxxxxxxxxxxxxx'
st, r = call('POST', f"/admin/deals/providers/{prov['id']}/test", admin, {'inventoryId': l['id']})
check('search says 401: logs in again and retries', st == 200 and r['price'] == 5000 and state['logins'] == 2, (st, r, state['logins']))

check('login body had the tenant code', state['loginBody'].get('tenantCode') == 'T1', state['loginBody'])
check('password hint does not show any of the password', prov['apiKeyHint'] == 'password saved', prov['apiKeyHint'])
st, r = call('PUT', f"/admin/deals/providers/{prov['id']}", admin, {**req, 'apiKey': None, 'stsnp': {**cfg, 'module': 'REAL'}})
byTitle = {x['title']: x['id'] for x in flights}
def stest(title): return call('POST', f"/admin/deals/providers/{prov['id']}/test", admin, {'inventoryId': byTitle[title]})
st, r = stest('DEL → DXB | Emirates EK 511 (Coastal block)')
check("like for like: the listing's own flight (EK 511 = STSNP's EK0511), not the cheaper EK515 or other airlines", st == 200 and r['price'] == 21000 and r['carrier'] == 'Emirates (EK511) · same flight', (st, r))
st, r = stest('DEL → DXB Group Fare | Air India')
check('flight not found: the same airline lowest that day, never another airline', st == 200 and r['price'] == 7363 and 'Air India' in r['carrier'] and 'AI995 not found' in r['carrier'], (st, r))
st, r = stest('BOM → SIN Special Fare | Singapore Airlines')
check('airline not on STSNP that day: no comparison, route lowest shown for information', st == 200 and r['price'] is None and 'no Singapore Airlines flight' in (r['error'] or '') and '4810' in r['error'], (st, r))
st, r = call('POST', '/admin/deals/refresh', admin)
check('before switching on: nothing due (simulated prices are current)', st == 200 and r['message'].startswith('Nothing due'), r)
call('PUT', f"/admin/deals/providers/{prov['id']}", admin, {**req, 'isActive': True, 'apiKey': None, 'stsnp': {**cfg, 'module': 'REAL'}})
st, r = call('POST', '/admin/deals/refresh', admin)
check('switched on but "Test prices" still chosen for flights: nothing due', r['message'].startswith('Nothing due'), r)
ds = call('GET', '/admin/deals/settings', admin)[1]['settings']
st, r = call('PUT', '/admin/deals/settings', admin, {**ds, 'providers': {**(ds.get('providers') or {}), 'Airline': prov['id']}})
check('admin picks STSNP for flights (Deals & Comparison)', st == 200, (st, r))
st, r = call('POST', '/admin/deals/refresh', admin)
check('switching STSNP on makes flight listings due: Refresh now fetches STSNP prices', st == 200 and r['message'].startswith('Ran '), r)
q = [x for x in call('GET', '/admin/deals/quotes', admin)[1] if x['category'] == 'Airline' and x['source'] == 'STSNP']
check('saved quotes come from STSNP, one per airline / flight', any(x.get('lowestPrice') == 21000 for x in q) and any(':EK:EK511:' in x['key'] for x in q), [(x['key'], x.get('lowestPrice')) for x in q])
st, r = call('POST', '/admin/deals/refresh', admin)
check('then nothing due again', r['message'].startswith('Nothing due'), r)
st, r = call('PUT', f"/admin/deals/providers/{prov['id']}", admin, {**req, 'apiKey': None, 'stsnp': {**cfg, 'username': 'someone-else'}})
check('edit without retyping the password keeps it', st in (200, 204), (st, r))
st, r = call('POST', f"/admin/deals/providers/{prov['id']}/test", admin, {'inventoryId': l['id']})
check('wrong login: clear message', st == 400 and 'login failed' in json.dumps(r), (st, r))

# ---------- STSNP hotels ----------
hcard = [p for p in call('GET', '/admin/deals/providers', admin)[1] if p['kind'] == 'StsnpHotel']
check('STSNP Hotels card is there from the start, off, hotels only', len(hcard) == 1 and not hcard[0]['isActive'] and hcard[0]['categories'] == ['Hotel'], hcard)
hreq = {**req, 'name': 'STSNP Hotels', 'kind': 'StsnpHotel', 'apiKey': 'S3cret"pw', 'urlTemplate': 'http://127.0.0.1:5097/hotel', 'stsnp': {**cfg, 'username': 'mp4user', 'tenantId': 'T1'}}
st, r = call('PUT', f"/admin/deals/providers/{hcard[0]['id']}", admin, hreq)
check('admin sets the hotel login', st in (200, 204), (st, r))
hotels = {x['title']: x['id'] for x in call('GET', '/admin/deals/test-listings', admin)[1] if x['category'] == 'Hotel'}
taj = next(i for t, i in hotels.items() if 'Taj Coromandel' in t)
st, r = call('POST', f"/admin/deals/providers/{hcard[0]['id']}/test", admin, {'inventoryId': taj})
check('hotel: the listing\'s own hotel in its city (not the same name in Rishikesh, not a different hotel)', st == 200 and r['price'] == 10730 and r['carrier'] == 'TAJ COROMANDEL · Luxury King Room, Room Only', (st, r))
hs = state['hotelSearches'][-1]
check('hotel search: that hotel, one room, 2 adults, one night, listing currency', [x['masterHotelID'] for x in state['hotelSearches']] == [611] and hs['adults'] == 2 and hs['rooms'] == 1 and hs['searchType'] == 2 and hs['checkIn'] < hs['checkOut'] and hs['displayCurrency'] == 'INR', state['hotelSearches'])
check('the supplier behind the price is not shown', 'TBO' not in (r.get('carrier') or ''), r.get('carrier'))
other = next(i for t, i in hotels.items() if 'Marriott' in t)
st, r = call('POST', f"/admin/deals/providers/{hcard[0]['id']}/test", admin, {'inventoryId': other})
check('hotel not on STSNP: clear message, no price', st == 200 and r['price'] is None and 'no hotel named' in (r['error'] or ''), (st, r))
check('MP4 never calls book', not any('book' in x for x in state['paths']), [x for x in state['paths'] if 'book' in x])

srv.shutdown()
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
