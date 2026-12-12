"""Transfer limits (2 Dec 2026): pickup and drop in different countries and the trip distance, warn (the agent may go on) or block
(refused), with per-country and per-vehicle-type limits, in transfer search, the live check (also picked map points), booking,
transfer requests (428 "send anyway?" then acceptWarning) and the seller's car rate card. Super admin saves the settings.
Normal API with demo data (the Goa per-km cabs): python tests/api/transferlimitcheck.py   (M4T_API for another address)
The test puts the settings back at the end.
"""
import json, os, sys, urllib.request as u, urllib.error
from datetime import datetime, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('M4T_API', 'http://127.0.0.1:5082') + '/api'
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

admin, globe = login('admin@marketplace4travel.com', 'Admin@1234'), login('globe@demo.m4t')
st, original = call('GET', '/admin/transfer-limits', admin)
check('admin reads the limits (defaults: on, other country = warn, 400 / 1,500 km)', st == 200 and original['enabled'] and original['crossBorder'] in ('allow', 'warn', 'block'), (st, original))
def put(**kw): return call('PUT', '/admin/transfer-limits', admin, {**original, 'countries': {}, 'vehicles': {}, 'allowedPairs': [], **kw})
def chk(f, t, vt=None): return call('POST', '/transfer-limits/check', None, {'from': f, 'to': t, 'vehicleType': vt})[1]

try:
    st, r = put(enabled=True, crossBorder='warn', warnKm=400, blockKm=1500)
    check('Super admin saves the limits', st == 200 and r['settings']['blockKm'] == 1500, (st, r))
    st, r = put(warnKm=500, blockKm=400)
    check('warning distance must be below the block distance', st == 400, (st, r))
    st, r = put(crossBorder='sometimes')
    check('other country must be allow / warn / block', st == 400, (st, r))
    check('agencies can\'t change the limits', call('PUT', '/admin/transfer-limits', globe, original)[0] in (401, 403))

    # ---- the live check (no login: also the public search) ----
    c = chk('Goa Mopa Airport (GOX)', 'Calangute')
    check('a trip inside one country under the limits = ok', c['level'] == 'ok' and c['fromCountry'] == 'India' and c['toCountry'] == 'India' and 20 < c['km'] < 50, c)
    c = chk('Pinned near Hatta, Dubai, United Arab Emirates @24.80,56.10', 'Hotel X, Sohar, Oman @24.35,56.70')
    check('map pins in two countries (UAE → Oman) = warning about the border', c['level'] == 'warn' and c['fromCountry'] == 'United Arab Emirates' and c['toCountry'] == 'Oman' and 'border' in c['reasons'][0], c)
    c = chk('Dubai International Airport (DXB)', 'Mumbai Airport T2 (BOM)')
    check('a 2,500 km trip = blocked, the block reason first', c['level'] == 'block' and 'longest transfer' in c['reasons'][0], c)
    put(crossBorder='block')
    c = chk('Pinned near Hatta, Dubai, United Arab Emirates @24.80,56.10', 'Hotel X, Sohar, Oman @24.35,56.70')
    check('other country on block = refused', c['level'] == 'block' and 'between countries' in c['reasons'][0], c)
    put(crossBorder='block', allowedPairs=['UAE | Oman'])
    st, s = call('GET', '/admin/transfer-limits', admin)
    check('allowed pairs are tidied to country names', s['allowedPairs'] == ['United Arab Emirates ↔ Oman'], s['allowedPairs'])
    c = chk('Hotel X, Sohar, Oman @24.35,56.70', 'Pinned near Hatta, Dubai, United Arab Emirates @24.80,56.10')
    check('an allowed pair passes in either direction', c['level'] == 'ok', c)
    put(enabled=False, crossBorder='block', warnKm=1, blockKm=2)
    check('limits off = everything ok', chk('Dubai International Airport (DXB)', 'Mumbai Airport T2 (BOM)')['level'] == 'ok')

    # ---- search, booking and requests with small limits on the Goa trip (about 30 km) ----
    at = (datetime.now() + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0).isoformat()
    q = {'from': 'Goa Mopa Airport (GOX)', 'to': 'Calangute', 'pickupAt': at, 'adults': 2, 'children': 0, 'infants': 0, 'bags': 2, 'return': False}
    put(warnKm=20, blockKm=1000)
    st, res = call('POST', '/search/transfers', globe, q)
    check('search: a long-ish trip shows the warning with the results', st == 200 and (res.get('limit') or {}).get('level') == 'warn' and len(res['offers']) > 0, (st, res.get('limit'), len(res.get('offers', []))))
    st, pub = call('POST', '/public/search/transfers', None, q)
    check('public search carries the warning too', st == 200 and (pub.get('limit') or {}).get('level') == 'warn', (st, pub.get('limit')))
    sedan = next((o for o in res['offers'] if o['optionId'] == 'km' and 'Sedan' in o['title'] and not o.get('vehicleId')), None)
    tt = next((o for o in res['offers'] if o.get('vehicleId') == 'tt'), None)
    check('the Goa sedan and its Tempo Traveller are offered', sedan and tt, [(o['title'], o.get('vehicleId')) for o in res['offers']])

    put(vehicles={'Tempo Traveller': {'warnKm': 0, 'blockKm': 10}})
    st, res = call('POST', '/search/transfers', globe, q)
    check('per vehicle type: the Tempo Traveller (block 10 km) drops out, the sedan stays',
          st == 200 and not any(o.get('vehicleId') == 'tt' for o in res['offers']) and any(o['optionId'] == 'km' and 'Sedan' in o['title'] for o in res['offers']), [(o['title'], o.get('vehicleId')) for o in res['offers']])
    trip = {'return': False, 'pickupAt': at, 'flightNumber': None, 'adults': 2, 'children': 0, 'infants': 0, 'bags': 2, 'pickupAddress': None, 'dropAddress': None, 'returnAt': None,
            'returnFlightNumber': None, 'reverse': False, 'from': q['from'], 'to': q['to']}
    if sedan:
        st, b = call('POST', '/bookings', globe, {'inventoryId': sedan['inventoryId'], 'quantity': 1, 'travelDate': at[:10], 'travellers': [{'name': 'A'}], 'customerName': 'A', 'customerPhone': '9000000001',
                                                  'payDirect': True, 'rate': {'optionId': 'km', 'trip': trip, 'vehicleId': 'tt'}})
        check('booking the Tempo Traveller over its block distance is refused', st == 400 and 'longest transfer' in b['message'] and 'Tempo' in b['message'], (st, b))

    put(countries={'India': {'warnKm': 0, 'blockKm': 25}})
    st, res = call('POST', '/search/transfers', globe, q)
    check('per country: India blocks above 25 km, search shows only the reason', st == 200 and not res['offers'] and (res.get('limit') or {}).get('level') == 'block' and '25 km' in (res.get('message') or ''), (st, res.get('message'), res.get('limit')))
    if sedan:
        st, b = call('POST', '/bookings', globe, {'inventoryId': sedan['inventoryId'], 'quantity': 1, 'travelDate': at[:10], 'travellers': [{'name': 'A'}], 'customerName': 'A', 'customerPhone': '9000000001',
                                                  'payDirect': True, 'rate': {'optionId': 'km', 'trip': trip}})
        check('booking a blocked trip is refused (also when sent straight to the API)', st == 400 and 'longest transfer' in b['message'], (st, b))
    req = {**q, 'to': 'Baga', 'returnAt': None, 'mode': 'Quotes', 'vehicleType': 'SUV', 'pickupAddress': None, 'dropAddress': None, 'flightNumber': None, 'notes': None}
    st, r = call('POST', '/transfer-requests', globe, req)
    check('transfer request for a blocked trip is refused', st == 400 and 'longest transfer' in r['message'], (st, r))

    put(warnKm=20, blockKm=1000)
    st, r = call('POST', '/transfer-requests', globe, req)
    check('transfer request with a warning: 428 asks first', st == 428 and 'anyway' in r['message'], (st, r))
    st, r = call('POST', '/transfer-requests', globe, {**req, 'acceptWarning': True})
    check('…sent with acceptWarning it goes through', st in (200, 201) and r.get('reference'), (st, r))

    # ---- the seller's car rate card ----
    put(warnKm=400, blockKm=1500)
    st, lim = call('GET', '/transfer-limits', globe)
    check('agencies read the platform limits (for the rate card form)', st == 200 and lim['blockKm'] == 1500, (st, lim))
    owner = None
    if sedan:
        for e in ('coastal@demo.m4t', 'himalaya@demo.m4t', 'skyline@demo.m4t', 'citytours@demo.m4t', 'desert@demo.m4t'):
            t = login(e); st, inv = call('GET', f"/inventory/{sedan['inventoryId']}", t)
            if st == 200 and inv.get('rateCard'): owner = (t, inv); break
    check('found the Goa sedan seller', owner, sedan and sedan['inventoryId'])
    if owner:
        t, inv = owner
        base = {k: inv[k] for k in ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice',
                'visibility', 'bookingMode', 'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent',
                'agentMarkupType', 'agentMarkup', 'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale',
                'advertiseDeal', 'allowPartnerChannels') if k in inv}
        base['selectedAgentIds'] = []
        card = inv['rateCard']
        st, r = call('PUT', f"/inventory/{inv['id']}", t, {**base, 'rateCard': {**card, 'km': {**card['km'], 'maxKm': 2000}}})
        check('rate card: a longest trip above the block distance is refused', st == 400 and '1,500' in r['message'], (st, r))
        far = {**card, 'options': card['options'] + [{'id': '', 'group': 'Airport transfer', 'place': 'Goa Mopa Airport (GOX)', 'title': 'Dubai International Airport (DXB)', 'price': 9000}]}
        st, r = call('PUT', f"/inventory/{inv['id']}", t, {**base, 'rateCard': far})
        check('rate card: a route over the limits is refused with the route named', st == 400 and 'Dubai' in r['message'], (st, r))
        st, r = call('PUT', f"/inventory/{inv['id']}", t, {**base, 'rateCard': card})
        check('rate card within the limits still saves', st == 200, (st, r))
finally:
    st, r = call('PUT', '/admin/transfer-limits', admin, original)
    check('settings put back', st == 200, (st, r))

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
