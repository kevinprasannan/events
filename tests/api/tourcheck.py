"""Sightseeing: attractive tour data on search cards and the listing, time slots with places per date, ticket types priced separately,
add-ons per person, slot capacity held and freed, booking rules, seller validation.
Run on fresh demo data with simulated payments: python tests/api/tourcheck.py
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


buyer = login('buyer@demo.m4t'); globe = login('globe@demo.m4t'); coastal = login('coastal@demo.m4t')
day = (dt.date.today() + dt.timedelta(days=3)).isoformat()

# ---------- Search cards ----------
st, res = call('POST', '/search', buyer, {'category': 'Sightseeing', 'place': 'Goa', 'date': day, 'nights': None, 'quantity': 2})
results = res['results'] if st == 200 else []
her = next((r for r in results if r['title'].startswith('North Goa Heritage')), None)
t = her['tour'] if her else None
check('heritage tour found with a tour card', t and t['category'] == 'City & heritage tour' and t['duration'] == '8 hours' and t['times'] == ['08:30', '13:30'], t)
check('card badges, languages, highlights, photos', t and 'Free cancellation' in t['badges'] and 'Hotel pickup' in t['badges'] and 'Mobile ticket' in t['badges']
      and 'Konkani' in t['languages'] and len(t['highlights']) == 3 and t['images'][0] == '/demo/old-goa.svg' and t['stops'] == 4, t)
check('price from the adult ticket at the buyer level (1800 x 1.1)', her and near(her['offers'][0]['price'], 1980), her and her['offers'][0]['price'])
st, pub = call('POST', '/public/search', None, {'category': 'Sightseeing', 'place': 'Goa', 'date': day, 'nights': None, 'quantity': 1})
check('public search shows tour cards too', st in (200, 401) and (st == 401 or any(r.get('tour') for r in pub['results'])), st)

# ---------- Listing ----------
tid = her['offers'][0]['inventoryId']
st, item = call('GET', f'/marketplace/{tid}', buyer)
pk = item['package'] if st == 200 else {}
tk = {x['name']: x for x in pk.get('tickets', [])}
check('tickets at buyer prices: adult 1980, child 1210, senior 1650', near(tk.get('Adult', {}).get('price'), 1980) and near(tk.get('Child', {}).get('price'), 1210) and near(tk.get('Senior', {}).get('price'), 1650), tk)
check('stops with photos and admission, slots, meeting point, pickup', len(pk.get('stops', [])) == 4 and pk['stops'][0]['admission'] and pk['stops'][2]['image'] and len(pk['slots']) == 2
      and pk['pickup'] and pk['meetingPoint'] and pk['freeCancelHours'] == 24, pk.get('stops'))
st, slots = call('GET', f'/marketplace/{tid}/tour-slots?date={day}', buyer)
check('places per slot on the date', st == 200 and [(s['time'], s['left']) for s in slots] == [('08:30', 20), ('13:30', 15)], slots)
s1 = slots[0]['id']; adult = tk['Adult']['id']; child = tk['Child']['id']

# ---------- Quote and booking ----------
def rate(slot, tickets, extras=()): return {'optionId': 'tour', 'guided': False, 'extras': list(extras), 'tour': {'slotId': slot, 'tickets': tickets}}
def book(t, qty, r): return call('POST', '/bookings', t, {'inventoryId': tid, 'quantity': qty, 'travelDate': day, 'customerName': 'Neha', 'customerPhone': '9000000020', 'notes': None,
                                                         'payDirect': True, 'travellers': [{'name': f'P{k}', 'age': 30, 'gender': 'Female', 'documentNumber': None} for k in range(qty)], 'rate': r})
st, q = call('POST', '/marketplace/quote', buyer, {'inventoryId': tid, 'quantity': 3, 'travelDate': day, 'nights': None, 'rate': rate(s1, {adult: 2, child: 1})})
check('quote: 2 adults + 1 child = (1800 x 2 + 1100) x 1.1', st == 200 and near(q['total'], 5170), q)
st, q = call('POST', '/marketplace/quote', buyer, {'inventoryId': tid, 'quantity': 3, 'travelDate': day, 'nights': None, 'rate': rate(s1, {adult: 2, child: 1}, ['a1'])})
check('add-on per person: + 300 x 3 (x 1.1)', st == 200 and near(q['total'], 6160), q)
st, r = book(buyer, 3, rate(None, {adult: 2, child: 1}))
check('booking needs a time', st == 400 and 'time' in r['message'].lower(), r)
st, r = book(buyer, 3, rate(s1, {}))
check('booking needs the tickets', st == 400 and 'ticket' in r['message'].lower(), r)
st, r = book(buyer, 2, rate(s1, {adult: 2, child: 1}))
check('tickets must match travellers', st == 400 and 'match' in r['message'], r)
st, b = book(buyer, 3, rate(s1, {adult: 2, child: 1}, ['a1']))
sd = (b.get('serviceDetails') or '') if st == 200 else ''
check('booking placed with time, tickets and add-on', st == 200 and near(b['totalAmount'], 6160) and '08:30 (Morning)' in sd and '2 × Adult' in sd and '1 × Child' in sd and 'thali' in sd, (st, sd or b))
st, slots = call('GET', f'/marketplace/{tid}/tour-slots?date={day}', buyer)
check('slot places now 17 at 08:30, 15 at 13:30', [s['left'] for s in slots] == [17, 15], slots)
st, big = book(globe, 15, rate(s1, {adult: 15}))
check('15 more adults fit the 08:30 tour', st == 200, big)
st, r = book(globe, 3, rate(s1, {adult: 3}))
check('full slot refused with places left', st == 400 and 'Only 2 place' in r['message'], r)
st, r = call('POST', f"/bookings/{big['id']}/cancel", globe, {'note': None})
check('cancel frees the places', st == 200 and call('GET', f'/marketplace/{tid}/tour-slots?date={day}', buyer)[1][0]['left'] == 17, r)
other = (dt.date.today() + dt.timedelta(days=5)).isoformat()
check('other dates have their own places', call('GET', f'/marketplace/{tid}/tour-slots?date={other}', buyer)[1][0]['left'] == 20, None)

# ---------- Dubai (AED) ----------
st, res = call('POST', '/search', globe, {'category': 'Sightseeing', 'place': 'Dubai', 'date': day, 'nights': None, 'quantity': 1})
dub = next((r for r in res['results'] if r['title'].startswith('Dubai City Tour')), None)
check('Dubai tour: skip the line badge, AED adult price 299 x 1.1', dub and 'Skip the line' in dub['tour']['badges'] and dub['offers'][0]['currency'] == 'AED' and near(dub['offers'][0]['price'], 328.9), dub and (dub['tour'], dub['offers'][0]['price']))

# ---------- Seller validation ----------
st, inv = call('GET', f'/inventory/{tid}', coastal)
keys = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
base = {k: inv[k] for k in keys}; base['selectedAgentIds'] = []
p = inv['package']
check('seller sees own ticket prices', any(x['price'] == 1800 for x in p['tickets']), p['tickets'])
st, r = call('PUT', f'/inventory/{tid}', coastal, {**base, 'package': {**p, 'slots': p['slots'] + [{**p['slots'][0], 'id': ''}]}})
check('two slots at the same time refused', st == 400 and 'same time' in r['message'], r)
st, r = call('PUT', f'/inventory/{tid}', coastal, {**base, 'package': {**p, 'slots': [{**p['slots'][0], 'capacity': 0}]}})
check('slot with no places refused', st == 400, r)
st, r = call('PUT', f'/inventory/{tid}', coastal, {**base, 'package': {**p, 'tickets': [{**p['tickets'][0], 'price': -5}]}})
check('negative ticket price refused', st == 400, r)
st, r = call('PUT', f'/inventory/{tid}', coastal, {**base, 'package': {**p, 'slots': p['slots'] + [{'id': '', 'time': '17:00', 'capacity': 10, 'label': 'Sunset'}]}})
check('seller adds a 17:00 slot', st == 200 and [x['time'] for x in r['package']['slots']] == ['08:30', '13:30', '17:00'], r if st != 200 else r['package']['slots'])

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
