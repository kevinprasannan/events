"""Transfers: rate-card transfer details (return price, private / shared, night surcharge, notice, capacity), the Transfers search
(both directions, vehicles needed, return, night) for agents / public / portal, and booking with the journey.
Run on fresh demo data with simulated payments: python tests/api/transfercheck.py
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


globe = login('globe@demo.m4t'); buyer = login('buyer@demo.m4t'); desert = login('desert@demo.m4t')
day = (dt.date.today() + dt.timedelta(days=10)).isoformat()
LHR, CEN = 'Heathrow (LHR)', 'Central London'


def search(t, frm, to, adults=2, bags=2, time='10:00', ret=False, ret_time='18:00', children=0, infants=0, path='/search/transfers'):
    return call('POST', path, t, {'from': frm, 'to': to, 'pickupAt': f'{day}T{time}', 'adults': adults, 'children': children, 'infants': infants, 'bags': bags,
                                   'return': ret, 'returnAt': f'{day}T{ret_time}' if ret else None})


def by(offers, word): return next((o for o in offers if word in o['title']), None)


# ---------- Options ----------
st, opts = call('GET', '/search/transfers/options', globe)
picks = {p['from']: p for p in opts['pickups']} if st == 200 else {}
check('pickup points: airports, stations and zones', LHR in picks and 'Goa Airport (GOI)' in picks and 'St Pancras' in picks and picks[LHR]['kind'] == 'Airport transfer', list(picks)[:12])
check('Heathrow serves Central London, Gatwick listed', CEN in picks.get(LHR, {}).get('to', []) and 'Gatwick (LGW)' in picks, picks.get(LHR))
check('zones go back to the airport (departures)', picks.get(CEN, {}).get('kind') == 'Zone' and LHR in picks[CEN]['to'], picks.get(CEN))

# ---------- Search: one way, 2 adults ----------
st, r = search(globe, LHR, CEN)
offers = r['offers'] if st == 200 else []
e, v, sh = by(offers, 'E-Class'), by(offers, 'V-Class'), by(offers, 'Shuttle')
check('three vehicles serve Heathrow -> Central London', e and v and sh, [o['title'] for o in offers])
check('E-Class: one vehicle, Open price 85 x 1.1', e and e['vehicles'] == 1 and near(e['total'], 93.5) and e['seats'] == 3 and e['bags'] == 3 and not e['shared'], e)
check('shuttle shared, per person: 22 x 1.1 x 2', sh and sh['shared'] and near(sh['total'], 48.4), sh)
check('transfer facts: journey time, free waiting, meet & greet, free cancellation', e and e['minutes'] == 60 and e['freeWaitMinutes'] == 60 and e['meetGreet'] and e['freeCancelHours'] == 24, e)
check('cheapest first', [o['total'] for o in offers] == sorted(o['total'] for o in offers), [o['total'] for o in offers])
check('agents see supplier SLA / trust on offers', e and e.get('trust') is not None, e and e.get('trust'))

# ---------- Bigger group: more vehicles ----------
st, r = search(globe, LHR, CEN, adults=5, bags=5)
e5, v5 = by(r['offers'], 'E-Class'), by(r['offers'], 'V-Class')
check('5 passengers: E-Class needs 2 vehicles (3 seats each)', e5 and e5['vehicles'] == 2 and near(e5['total'], 187), e5)
check('5 passengers: V-Class fits in one (7 seats)', v5 and v5['vehicles'] == 1 and near(v5['total'], 132), v5)
st, r = search(globe, LHR, CEN, adults=2, bags=6)
check('bags count too: 6 bags in the E-Class = 2 vehicles', by(r['offers'], 'E-Class')['vehicles'] == 2, by(r['offers'], 'E-Class'))

# ---------- Return, night, reverse ----------
st, r = search(globe, LHR, CEN, ret=True)
check('return uses the return price: 160 x 1.1', near(by(r['offers'], 'E-Class')['total'], 176), by(r['offers'], 'E-Class'))
st, r = search(globe, LHR, CEN, time='23:30')
en = by(r['offers'], 'E-Class')
check('night pickup: +20% (85 x 1.2 x 1.1)', en and near(en['total'], 112.2) and en['nightSurcharge'], en)
check('shuttle has no night surcharge', near(by(r['offers'], 'Shuttle')['total'], 48.4), by(r['offers'], 'Shuttle'))
st, r = search(globe, CEN, LHR)
er = by(r['offers'], 'E-Class') if st == 200 else None
check('departure: Central London -> Heathrow finds the same vehicles', er and er['reverse'] and er['from'] == CEN and er['to'] == LHR and near(er['total'], 93.5), er)
st, r = search(globe, LHR, 'Nowhere')
check('route nobody serves: empty with a message', st == 200 and not r['offers'] and r['message'], r)
st, r = call('POST', '/search/transfers', globe, {'from': LHR, 'to': CEN, 'pickupAt': f'{day}T10:00', 'adults': 2, 'children': 0, 'infants': 0, 'bags': 2, 'return': True, 'returnAt': f'{day}T08:00'})
check('return before the pickup refused', st == 400, r)

# ---------- India: Goa airport ----------
st, r = search(buyer, 'Goa Airport (GOI)', 'North Goa (Calangute / Baga)', adults=6, bags=4)
zone = [o for o in r['offers'] if o['optionId'] != 'km']  # the per-km Goa cabs (kmtransfercheck) also show up here
sd, tt = by(zone, 'Dzire'), by(zone, 'Tempo')
check('Goa, 6 people: sedan x2 (4 seats / 2 bags) = 2 x 1800 x 1.1', sd and sd['vehicles'] == 2 and near(sd['total'], 3960) and sd['currency'] == 'INR', sd)
check('Goa, 6 people: Tempo Traveller x1 = 4200 x 1.1', tt and tt['vehicles'] == 1 and near(tt['total'], 4620), tt)

# ---------- Public and portal ----------
st, pub = search(None, LHR, CEN, path='/public/search/transfers')
check('public transfers search answers (Open price or "log in")', st in (200, 401) and (st == 401 or len(pub['offers']) >= 3), (st, pub if st != 200 else len(pub['offers'])))
st, po = call('GET', '/sites/wanderlust/search/transfers/options')
check('portal transfers options answer', st in (200, 404), (st, po))

# ---------- Rate card on the listing ----------
st, item = call('GET', f"/marketplace/{e['inventoryId']}", globe)
lc = next(o for o in item['rateCard']['options'] if o['id'] == 'lhr-cen')
check('listing shows return price and transfer facts at the buyer price', near(lc['returnPrice'], 176) and lc['meetGreet'] and lc['freeWaitMinutes'] == 60 and not lc['shared'], lc)
check('listing shows the transfer rules', item['rateCard']['transfer']['nightPercent'] == 20 and item['rateCard']['transfer']['freeCancelHours'] == 24, item['rateCard'].get('transfer'))

# ---------- Booking with the journey ----------
trip = {'return': True, 'pickupAt': f'{day}T09:30', 'flightNumber': 'BA 142', 'adults': 2, 'children': 1, 'infants': 0, 'bags': 3, 'pickupAddress': 'Terminal 5',
        'dropAddress': 'The Langham, Regent Street', 'returnAt': (dt.date.today() + dt.timedelta(days=17)).isoformat() + 'T06:00', 'returnFlightNumber': 'BA 143', 'reverse': False}
req = {'inventoryId': e['inventoryId'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Ravi Kumar'}], 'customerName': 'Ravi Kumar', 'customerPhone': '9000012000',
       'notes': None, 'payDirect': True, 'rate': {'optionId': 'lhr-cen', 'guided': False, 'extras': ['assist'], 'trip': trip}}
st, q = call('POST', '/marketplace/quote', globe, {'inventoryId': e['inventoryId'], 'quantity': 1, 'travelDate': None, 'nights': None, 'rate': req['rate']})
# Return 160 (the 06:00 return is not night: night ends 06:00) + meet & assist 25 -> (160 + 25) x 1.1
check('quote: return + meet & assist = (160 + 25) x 1.1', st == 200 and near(q['total'], 203.5), q)
st, b = call('POST', '/bookings', globe, req)
sd2 = (b.get('serviceDetails') or '') if st == 200 else ''
check('booking placed with the journey', st == 200 and near(b['totalAmount'], 203.5), b)
check('booking shows route, private, return', 'Heathrow (LHR) → Central London · Private · Return' in sd2, sd2)
check('booking shows pickup time and flight', 'BA 142' in sd2 and '09:30' in sd2 and 'BA 143' in sd2, sd2)
check('booking shows passengers, bags and addresses', '2 adult(s), 1 child(ren), 3 bag(s)' in sd2 and 'Terminal 5' in sd2 and 'The Langham' in sd2, sd2)
check('booking shows meet & greet, free waiting, extra', 'Meet & greet' in sd2 and '60 min free waiting' in sd2 and '+ Meet & assist' in sd2, sd2)
check('travel date = pickup date', st == 200 and (b.get('travelDate') or '').startswith(day), b.get('travelDate') if st == 200 else None)
st, sales = call('GET', '/bookings?scope=sales', desert)
items = sales['items'] if isinstance(sales, dict) and 'items' in sales else sales
check('seller sees the journey on the sale', st == 200 and b.get('reference') and any(x['reference'] == b['reference'] and 'BA 142' in (x['serviceDetails'] or '') for x in items), None)

big = {**req, 'rate': {**req['rate'], 'trip': {**trip, 'adults': 5, 'return': False, 'returnAt': None}}}
st, r = call('POST', '/bookings', globe, big)
check('5 passengers in one 3-seat car refused (book 2)', st == 400 and 'Book 2 vehicles' in r['message'], r)
st, r = call('POST', '/bookings', globe, {**big, 'quantity': 2})
check('...and accepted with 2 vehicles: (85 + 25) x 1.1 x 2', st == 200 and near(r['totalAmount'], 242), r if st != 200 else r['totalAmount'])
soon = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=1)).strftime('%Y-%m-%dT%H:%M')
st, r = call('POST', '/bookings', globe, {**req, 'inventoryId': v['inventoryId'], 'rate': {'optionId': 'lhr-cen', 'guided': False, 'extras': [], 'trip': {**trip, 'pickupAt': soon, 'return': False, 'returnAt': None}}})
check('pickup inside the minimum notice (4 h) refused', st == 400 and '4 hour' in r['message'], r)
st, r = call('POST', '/bookings', globe, {**req, 'quantity': 2, 'inventoryId': sh['inventoryId'], 'rate': {'optionId': 'lhr-cen', 'guided': False, 'extras': [], 'trip': {**trip, 'return': False, 'returnAt': None}}})
check('shared transfer booked once for the party (quantity 2 refused)', st == 400 and 'shared' in r['message'].lower(), r)
st, r = call('POST', '/bookings', globe, {**req, 'inventoryId': sh['inventoryId'], 'rate': {'optionId': 'lhr-cen', 'guided': False, 'extras': [], 'trip': {**trip, 'return': False, 'returnAt': None}}})
check('shared transfer for 3 passengers = 22 x 1.1 x 3', st == 200 and near(r['totalAmount'], 72.6) and 'Shared' in r['serviceDetails'], r)

# ---------- Seller: transfer details are checked ----------
st, inv = call('GET', f"/inventory/{e['inventoryId']}", desert)
keys = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
base = {k: inv[k] for k in keys}; base['selectedAgentIds'] = []
card = inv['rateCard']
check('seller sees own transfer details and rules', any(o.get('returnPrice') == 160 for o in card['options']) and card['transfer']['minNoticeHours'] == 4, card.get('transfer'))
noplace = {**card, 'options': [{**card['options'][0], 'place': ''}] + card['options'][1:]}
st, r = call('PUT', f"/inventory/{e['inventoryId']}", desert, {**base, 'rateCard': noplace})
check('transfer without a pickup point refused', st == 400 and 'pickup point' in r['message'], r)
st, r = call('PUT', f"/inventory/{e['inventoryId']}", desert, {**base, 'rateCard': {**card, 'transfer': {**card['transfer'], 'nightPercent': 300}}})
check('night surcharge above 200% refused', st == 400, r)
st, r = call('PUT', f"/inventory/{e['inventoryId']}", desert, {**base, 'rateCard': {**card, 'options': [{**o, 'shared': True} if o['id'] == 'lhr-hou' else o for o in card['options']]}})
check('seller switches a route to shared', st == 200 and next(o for o in r['rateCard']['options'] if o['id'] == 'lhr-hou')['shared'], r if st != 200 else None)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
