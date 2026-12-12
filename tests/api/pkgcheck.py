"""Package builder: package saved with a listing, shown to buyers (add-ons at the buyer's price), add-ons in quotes and bookings,
validation, portal item with the package. Run on fresh demo data: python tests/api/pkgcheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    hd = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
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


coastal = login('coastal@demo.m4t'); buyer = login('buyer@demo.m4t'); himalaya = login('himalaya@demo.m4t')
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels', 'rateCard', 'package')

# ---------- Seller side ----------
st, mine = call('GET', '/inventory', coastal)
goa = next(i for i in mine if i['title'].startswith('Goa Beach Escape'))
st, full = call('GET', f"/inventory/{goa['id']}", coastal)
pk = full['package']
check('demo package saved with the listing (4 days, 3 add-ons, FAQs)', pk and len(pk['itinerary']) == 4 and len(pk['addons']) == 3 and pk['faqs'], pk and (len(pk['itinerary']), len(pk['addons'])))
check('day details kept (transfers, meals, hotel, activities)', pk['itinerary'][0]['transfers'][0]['kind'] == 'Arrival' and pk['itinerary'][0]['transfers'][0]['from'] == 'Goa Airport (GOI)' and pk['itinerary'][0]['meals']['dinner'] and pk['itinerary'][0]['hotel']['name'], pk['itinerary'][0])
check('package itinerary counts toward completeness', 'Itinerary' not in (full.get('contentMissing') or []), full.get('contentMissing'))
base = {k: full.get(k) for k in KEYS}; base['selectedAgentIds'] = []
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': {**pk, 'itinerary': [{**pk['itinerary'][0], 'day': n} for n in range(1, 62)]}})
check('more than 60 days refused', st == 400 and '60 days' in r['message'], r)
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': {**pk, 'addons': pk['addons'] + [{'id': 'x', 'name': 'Bad', 'description': None, 'price': -5}]}})
check('negative add-on price refused', st == 400, r)
pk2 = {**pk, 'highlights': pk['highlights'] + ['Night market'], 'itinerary': pk['itinerary'] + [{'day': 5, 'title': 'Extra day', 'description': 'Free day at leisure', 'image': 'javascript:alert(1)', 'location': None, 'transfers': [{'kind': 'Teleport', 'from': 'Hotel', 'to': 'Beach', 'time': '10:00', 'vehicle': 'Sedan', 'shared': False, 'minutes': 99999, 'km': None, 'notes': None}], 'meals': None, 'hotel': None, 'flight': None, 'activities': []}]}
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': pk2})
check('seller edits the package (5 days, new highlight)', st == 200 and len(r['package']['itinerary']) == 5 and 'Night market' in r['package']['highlights'], st)
check('unsafe day photo link dropped', r['package']['itinerary'][4]['image'] is None, r['package']['itinerary'][4]['image'])
t5 = r['package']['itinerary'][4]['transfers'][0]
check('day transfer tidied (unknown kind -> Local, impossible minutes dropped)', t5['kind'] == 'Local' and t5['minutes'] is None and t5['vehicle'] == 'Sedan', t5)
st, mh = call('GET', '/inventory', coastal)
hotel = next(i for i in mh if i['category'] == 'Hotel')
st, hf = call('GET', f"/inventory/{hotel['id']}", coastal)
hb = {k: hf.get(k) for k in KEYS}; hb['selectedAgentIds'] = []
st, r = call('PUT', f"/inventory/{hotel['id']}", coastal, {**hb, 'package': pk})
check('package on a hotel listing refused', st == 400 and 'holidays' in r['message'].lower(), r)

# ---------- Buyer side ----------
st, item = call('GET', f"/marketplace/{goa['id']}", buyer)
bp = item.get('package')
check('buyer sees the package with add-ons at their price', bp and len(bp['addons']) == 3 and all(a['price'] and a['price'] >= 900 for a in bp['addons']), bp and bp['addons'])
check('net-only fields (child price, single supplement) not shown to buyers', bp and 'childPrice' not in bp and 'singleSupplement' not in bp, list(bp.keys()) if bp else None)
d = (dt.date.today() + dt.timedelta(days=20)).isoformat()
st, q0 = call('POST', '/marketplace/quote', buyer, {'inventoryId': goa['id'], 'quantity': 2, 'travelDate': d, 'nights': None})
st, q1 = call('POST', '/marketplace/quote', buyer, {'inventoryId': goa['id'], 'quantity': 2, 'travelDate': d, 'nights': None, 'rate': {'optionId': 'package', 'guided': False, 'extras': ['a1', 'a2']}})
add = sum(a['price'] for a in bp['addons'] if a['id'] in ('a1', 'a2'))
check('quote adds the ticked add-ons per person', st == 200 and abs(q1['total'] - q0['total'] - add * 2) < 1, (q0.get('total'), q1.get('total'), add))
st, r = call('POST', '/marketplace/quote', buyer, {'inventoryId': goa['id'], 'quantity': 1, 'travelDate': d, 'nights': None, 'rate': {'optionId': 'package', 'guided': False, 'extras': ['zzz']}})
check('unknown add-on refused', st == 400 and 'add-on' in r['message'].lower(), r)
st, bk = call('POST', '/bookings', buyer, {'inventoryId': goa['id'], 'quantity': 2, 'travelDate': d, 'travellers': [{'name': 'Asha'}], 'customerName': 'Asha', 'customerPhone': '9000000003', 'notes': None,
                                           'rate': {'optionId': 'package', 'guided': False, 'extras': ['a1', 'a2']}})
check('booking carries the add-ons and their price', st == 200 and abs(bk['totalAmount'] - q1['total']) < 1 and 'Dolphin trip' in (bk.get('serviceDetails') or ''), (st, bk.get('totalAmount') if st == 200 else bk, bk.get('serviceDetails') if st == 200 else None))

# ---------- Portal (sub-agent) ----------
st, hm = call('GET', '/inventory', himalaya)
act = next(i for i in hm if i['category'] in ('Activity', 'Sightseeing'))
st, af = call('GET', f"/inventory/{act['id']}", himalaya)
ab = {k: af.get(k) for k in KEYS}; ab['selectedAgentIds'] = [a['id'] for a in af.get('selectedAgents') or []]
light = {'overview': 'Fly over Solang valley.', 'highlights': ['Tandem flight', 'GoPro video'], 'tags': [], 'packageType': None, 'nights': None, 'days': None, 'destinations': [], 'starRating': None,
         'hotelCategory': None, 'groupSize': None, 'difficulty': 'Easy', 'tourManager': False, 'guide': True, 'airportTransfer': False, 'visaRequired': False, 'passportRequired': False, 'meals': None,
         'itinerary': [], 'addons': [{'id': 'v', 'name': 'Video', 'description': 'GoPro video of your flight', 'price': 500}], 'childPrice': None, 'singleSupplement': None, 'bookingDeadlineDays': None,
         'waitlist': False, 'faqs': [{'question': 'Age limit?', 'answer': '12 and above'}], 'goodToKnow': [], 'label': None}
st, r = call('PUT', f"/inventory/{act['id']}", himalaya, {**ab, 'package': light, 'allowPartnerChannels': True})
check('activity listing saves a light package', st == 200 and r['package']['addons'][0]['name'] == 'Video', (st, r if st != 200 else None))
st, lg = call('POST', '/sites/wanderlust/auth/login', None, {'email': 'subagent@demo.m4t', 'password': 'Demo@1234'})
sub = lg['token']
st, it = call('GET', f"/sites/wanderlust/catalog/{act['id']}", sub)
check('portal item shows the package (add-on at the portal price)', st == 200 and it.get('package') and it['package']['addons'][0]['price'] and it['package']['addons'][0]['price'] >= 500, (st, it.get('package') if st == 200 else it))

# Payment milestones and cancellation schedule (holidays)
full = call('GET', f"/inventory/{goa['id']}", coastal)[1]
pk3 = full['package']
check('demo Goa holiday: 30% on confirmation, 70% 21 days before; 75% / 50% refund', [(m['percent'], m['daysBefore']) for m in pk3['payments'] or []] == [(30, None), (70, 21)] and [(c['daysBefore'], c['refundPercent']) for c in pk3['cancellation'] or []] == [(30, 75), (15, 50)], (pk3.get('payments'), pk3.get('cancellation')))
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': {**pk3, 'payments': [{'label': 'Booking', 'percent': 30, 'daysBefore': None}, {'label': 'Balance', 'percent': 60, 'daysBefore': 21}]}})
check('milestones must add up to 100%', st == 400 and '100%' in r['message'], (st, r))
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': {**pk3, 'cancellation': [{'daysBefore': 30, 'refundPercent': 50}, {'daysBefore': 15, 'refundPercent': 75}]}})
check('the refund cannot grow closer to departure', st == 400, (st, r))
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': {**pk3, 'tourManager': True, 'packageType': 'International', 'visa': 'Included', 'visaNote': 'UAE e-visa',
    'payments': [{'label': 'Deposit', 'percent': 25, 'daysBefore': None}, {'label': 'Second', 'percent': 25, 'daysBefore': 45}, {'label': 'Balance', 'percent': 50, 'daysBefore': 15}],
    'cancellation': [{'daysBefore': 15, 'refundPercent': 25}, {'daysBefore': 45, 'refundPercent': 90}]}})
check('three milestones and steps saved in order; tour manager and visa kept', st == 200 and [m['daysBefore'] for m in r['package']['payments']] == [None, 45, 15]
      and [c['daysBefore'] for c in r['package']['cancellation']] == [45, 15] and r['package']['tourManager'] and r['package']['visa'] == 'Included', (st, r.get('package', r)))
st, it = call('GET', f"/marketplace/{goa['id']}", login('globe@demo.m4t'))
check('buyers see the payment and cancellation schedule', st == 200 and len(it['package']['payments']) == 3 and len(it['package']['cancellation']) == 2, st)

# Prices by occupancy (holidays)
full = call('GET', f"/inventory/{goa['id']}", coastal)[1]
fa = full['package']['fares']
check('demo Goa holiday has occupancy prices (twin = listing price)', fa and fa['twin'] == full['netPrice'] and fa['singleSupplement'] == 6500 and fa['infant'] == 2500 and fa['gst'], (fa, full.get('netPrice')))
st, r = call('PUT', f"/inventory/{goa['id']}", coastal, {**base, 'package': {**full['package'], 'fares': {**fa, 'triple': -5}}})
check('negative occupancy price refused', st == 400, (st, r))
b2 = login('buyer@demo.m4t')
st, it = call('GET', f"/marketplace/{goa['id']}", b2)
vf = it['package']['fares']
check('buyers see the fares at their price level', vf['twin'] == it['price'] and vf['hasSingle'] and vf['hasInfant'] and vf['singleSupplement'] >= 6500, vf)
pick = {'twin': 2, 'single': 1, 'triple': 0, 'childBed': 1, 'childNoBed': 0, 'infant': 1}
day = it['startDate'][:10] if it.get('startDate') else None
st, q = call('POST', '/marketplace/quote', b2, {'inventoryId': goa['id'], 'quantity': 4, 'travelDate': day, 'rate': {'optionId': 'package', 'guided': False, 'extras': [], 'package': pick}})
exp = 2 * vf['twin'] + (vf['twin'] + vf['singleSupplement']) + vf['childWithBed'] + vf['infant']
check('quote = 2 twin + 1 single + 1 child with bed + 1 infant', st == 200 and abs(q['total'] - exp) <= 4, (st, q, exp))
st, q2 = call('POST', '/marketplace/quote', b2, {'inventoryId': goa['id'], 'quantity': 3, 'travelDate': day, 'rate': {'optionId': 'package', 'guided': False, 'extras': [], 'package': {**pick, 'twin': 1}}})
check('twin share needs an even number', st == 400, (st, q2))
st, q3 = call('POST', '/marketplace/quote', b2, {'inventoryId': goa['id'], 'quantity': 5, 'travelDate': day, 'rate': {'optionId': 'package', 'guided': False, 'extras': [], 'package': pick}})
check('travellers must match the places', st == 400, (st, q3))
st, bk = call('POST', '/bookings', b2, {'inventoryId': goa['id'], 'quantity': 4, 'travelDate': day, 'travellers': [{'name': n} for n in ['A', 'B', 'C', 'D', 'E']], 'customerName': 'A', 'customerPhone': '9000000001', 'payDirect': True,
                                        'rate': {'optionId': 'package', 'guided': False, 'extras': [], 'package': pick}})
check('booked by occupancy, room types on the booking', st in (200, 201) and 'single room' in (bk.get('serviceDetails') or '') and 'infant' in (bk.get('serviceDetails') or '') and abs(bk['totalAmount'] - q['total']) <= 1, (st, bk if st >= 400 else bk.get('serviceDetails')))

print('\nFAILURES:', fails or 'none')
sys.exit(1 if fails else 0)
