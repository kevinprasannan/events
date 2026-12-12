"""Charter and MICE (owner, 25 Nov 2026: "Charter & MICE can add two products, so round about 15 products"; chose charter = private jet,
yacht / boat, coach / bus / car, helicopter, priced per trip / hour / day with guests and extras; MICE = packages per delegate with a minimum
group + a MICE enquiry that MICE suppliers quote on). Run on a normally started API with sample data: python tests/api/chartermicecheck.py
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

seller = login('test.premiumplusapi@test.m4t'); hs = login('test.basic@test.m4t')
inv = call('GET', '/inventory', seller)[1]
find = lambda cat, word: next((i for i in inv if i['category'] == cat and word in i['title']), None)
yacht, jet, coach, heli = find('Charter', 'yacht'), find('Charter', 'jet'), find('Charter', 'Coach'), find('Charter', 'Helicopter')
conf, incentive = find('Mice', 'Goa'), find('Mice', 'Dubai')
check('sample data: 4 charters (jet, helicopter, yacht, coach) and 2 MICE packages', all([yacht, jet, coach, heli, conf, incentive]), [i['title'] for i in inv if i['category'] in ('Charter', 'Mice')])

# ---- Charter ----
st, it = call('GET', f"/marketplace/{yacht['id']}", hs)
a = it.get('attributes') or {}
cv = a.get('charterView') or {}
check("buyer sees the charter terms at their level, never the seller's own (charter key hidden)", st == 200 and 'charter' not in a and cv.get('basis') == 'hour' and cv.get('minUnits') == 2 and cv.get('maxGuests') == 35, (st, list(a.keys())))
bbq = next((x for x in cv.get('extras', []) if x['id'] == 'bbq'), {})
check('extras at the buyer level (BBQ above the base 160)', (bbq.get('price') or 0) > 160, bbq)
day = (dt.date.today() + dt.timedelta(days=20)).isoformat()
def quote(t, listing, qty, pick, d=day):
    return call('POST', '/marketplace/quote', t, {'inventoryId': listing, 'quantity': qty, 'travelDate': d, 'nights': None, 'rate': {'optionId': 'charter', 'guided': False, 'extras': [], 'charter': pick}})
st, q0 = quote(hs, yacht['id'], 1, {'units': 3, 'guests': 20, 'extras': []})
st1, q1 = quote(hs, yacht['id'], 1, {'units': 3, 'guests': 20, 'extras': ['bbq', 'deco']})
deco = next((x for x in cv['extras'] if x['id'] == 'deco'), {})['price']
check('yacht 3 hours = 3 × the buyer rate per hour', st == 200 and abs(q0['total'] - it['price'] * 3) < 1.01, (q0, it['price']))
check('extras: BBQ per guest × 20 + decoration per booking', st1 == 200 and abs((q1['total'] - q0['total']) - (bbq['price'] * 20 + deco)) < 1.01, (q0 and q0.get('total'), q1 and q1.get('total'), bbq['price'], deco))
st, q = quote(hs, yacht['id'], 1, {'units': 1, 'guests': 5, 'extras': []})
check('1 hour is below the 2-hour minimum: refused', st == 400 and '2 to 8 hours' in json.dumps(q), (st, q))
st, q = quote(hs, yacht['id'], 1, {'units': 2, 'guests': 40, 'extras': []})
check('40 guests on a 35-guest yacht: refused', st == 400 and '35 guests' in json.dumps(q), (st, q))
st, q = quote(hs, yacht['id'], 2, {'units': 2, 'guests': 40, 'extras': []})
check('two yachts take 40 guests', st == 200, (st, q))
st, b = call('POST', '/bookings', hs, {'inventoryId': yacht['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Ravi Kumar'}], 'customerName': 'Ravi Kumar',
                                     'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False,
                                     'rate': {'optionId': 'charter', 'guided': False, 'extras': ['bbq'], 'charter': {'units': 3, 'guests': 20, 'time': '17:30', 'route': 'Marina → Palm → Atlantis', 'extras': ['bbq']}}})
sd = (b or {}).get('serviceDetails') or ''
check('handshake buyer books the yacht (Online): confirmed, charter details on the booking', st == 200 and b['status'] == 'Confirmed' and '3 hours' in sd and '20 guest' in sd and '17:30' in sd and 'BBQ' in sd and 'Atlantis' in sd, (st, b if st != 200 else sd))
st, q = quote(hs, coach['id'], 1, {'units': 2, 'guests': 40, 'extras': ['guide']})
check('coach per day: 2 days + guide per day', st == 200 and q['total'] > 2 * 14000, (st, q))
st, q = quote(hs, jet['id'], 1, {'units': 2, 'guests': 6, 'extras': []})
check('private jet per hour: quote at the buyer level', st == 200 and q['total'] > 2 * 210000, (st, q))
st, b = call('POST', '/bookings', hs, {'inventoryId': jet['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Ravi Kumar'}], 'customerName': 'Ravi Kumar',
                                     'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': True,
                                     'rate': {'optionId': 'charter', 'guided': False, 'extras': [], 'charter': {'units': 2, 'guests': 6, 'time': '09:00', 'extras': []}}})
check('private jet (Request only): a request, pending', st == 200 and b['status'] == 'Pending', (st, b))
st, opts = call('GET', '/search/options?category=Charter', hs)
places = [p.get('name') or p.get('label') or p.get('value') for p in (opts or {}).get('places', [])]
check('Search → Charter offers the charter bases as places', st == 200 and any('Dubai Marina' in (x or '') for x in places), (st, places))
st, r = call('POST', '/search', hs, {'category': 'Charter', 'place': next((x for x in places if 'Dubai Marina' in (x or '')), None), 'date': day, 'quantity': 1})
check('Search → Charter finds the yacht', st == 200 and 'yacht' in json.dumps(r).lower(), (st, str(r)[:300]))

# Fleet per date: the yacht listing has 2 boats; a date takes 2 charters, the next day is free again (stock is not used up).
import random
fd = (dt.date.today() + dt.timedelta(days=random.randint(60, 300))).isoformat()
def book_yacht(d):
    return call('POST', '/bookings', hs, {'inventoryId': yacht['id'], 'quantity': 1, 'travelDate': d, 'travellers': [{'name': 'Ravi Kumar'}], 'customerName': 'Ravi Kumar',
                                         'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False,
                                         'rate': {'optionId': 'charter', 'guided': False, 'extras': [], 'charter': {'units': 2, 'guests': 10, 'extras': []}}})
r1, r2, r3 = book_yacht(fd), book_yacht(fd), book_yacht(fd)
check('fleet of 2: two yachts on one date, the third is refused (fully booked)', r1[0] == 200 and r2[0] == 200 and r3[0] == 400 and 'Fully booked' in json.dumps(r3[1]), (r1[0], r2[0], r3))
nd = (dt.date.fromisoformat(fd) + dt.timedelta(days=1)).isoformat()
st, q = quote(hs, yacht['id'], 2, {'units': 2, 'guests': 10, 'extras': []}, nd)
check('the next day both yachts are free again', st == 200, (st, q))
st, it2 = call('GET', f"/marketplace/{yacht['id']}", hs)
check('the listing is not sold out by bookings (fleet kept)', it2['availableQuantity'] >= 1 and it2.get('status', 'Active') != 'SoldOut', it2.get('availableQuantity'))

# ---- MICE ----
st, m = call('GET', f"/marketplace/{conf['id']}", hs)
check('MICE package: day-by-day programme (package builder), minimum group shown', st == 200 and len(((m.get('package') or {}).get('itinerary') or [])) == 3 and (m.get('attributes') or {}).get('minGroup') == '50', (st, (m.get('package') or {}).get('itinerary') and len(m['package']['itinerary']), (m.get('attributes') or {}).get('minGroup')))
def book_mice(qty):
    return call('POST', '/bookings', hs, {'inventoryId': conf['id'], 'quantity': qty, 'travelDate': (dt.date.today() + dt.timedelta(days=40)).isoformat(), 'travellers': [{'name': 'Ravi Kumar'}],
                                         'customerName': 'Acme Corp', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': True})
st, b = book_mice(10)
check('MICE: 10 delegates is below the minimum 50: refused', st == 400 and 'at least 50' in json.dumps(b), (st, b))
st, b = book_mice(60)
check('MICE: 60 delegates: request sent (per delegate)', st == 200 and b['status'] == 'Pending' and b['quantity'] == 60, (st, b))

# ---- MICE enquiry = a product request in the MICE category ----
st, info = call('GET', '/product-requests/new-info?category=Mice', hs)
check('MICE enquiry: product requests accept the MICE category', st == 200 and info.get('enabled'), (st, info))
st, pr = call('POST', '/product-requests', hs, {'category': 'Mice', 'title': '3-day dealer conference in Goa for 120', 'details': 'Beach resort, gala night', 'origin': None, 'destination': 'Goa',
                                               'travelDate': (dt.date.today() + dt.timedelta(days=60)).isoformat(), 'endDate': None, 'quantity': 120, 'adults': 120, 'children': 0, 'budget': 2500000,
                                               'budgetCurrency': 'INR', 'fromInventoryId': None, 'expiryHours': 48,
                                               'fields': [{'label': 'MICE type', 'value': 'Conference'}, {'label': 'Delegates', 'value': '120'}, {'label': 'Needs', 'value': 'Meeting / conference hall, Rooms, Gala dinner'}]})
if st == 200:
    st2, inc = call('GET', '/product-requests/incoming', seller)
    got = any(x['id'] == pr['id'] for x in (inc or []))
    check('MICE enquiry reaches MICE suppliers (Requests for me)', got, [x.get('title') for x in (inc or [])][:5])
    call('POST', f"/product-requests/{pr['id']}/cancel", hs, {'reason': 'test'})
else:
    check('MICE enquiry sent', False, (st, pr))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
