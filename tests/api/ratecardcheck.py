"""Car rate card: services + extras, buyer price levels, quote, booking, portal order, validation. Run on fresh demo data."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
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
near = lambda a, b: a is not None and abs(a - b) < 0.011

globe = login('globe@demo.m4t'); desert = login('desert@demo.m4t'); sky = login('skyline@demo.m4t')

# ---- buyer view (Open price = seller price + 10%) ----
st, page = call('GET', '/marketplace?category=Car', globe)
car = next((i for i in page['items'] if i['title'].startswith('Mercedes-Benz E-Class')), None)
check('London car listed with a rate card and "from" price', car and car['rateCard'] and near(car['price'], 49.5) and car['currency'] == 'GBP', car and {k: car[k] for k in ('price', 'currency')})
st, d = call('GET', f"/marketplace/{car['id']}", globe)
opts = {o['id']: o for o in d['rateCard']['options']}; extras = {e['id']: e for e in d['rateCard']['extras']}
check('service prices at the buyer\'s level (Open +10%)', near(opts['lhr-cen']['price'], 93.5) and near(opts['full']['price'], 385) and opts['full']['hours'] == 8, opts['lhr-cen'])
check('guided / non-guided prices for day trips', near(opts['windsor']['price'], 264) and near(opts['windsor']['guidedPrice'], 352) and opts['windsor']['description'], opts['windsor'])
check('extras priced for the buyer', near(extras['assist']['price'], 27.5) and near(extras['empty']['price'], 66), extras)

# ---- quote ----
q = lambda rate, qty=1: call('POST', '/marketplace/quote', globe, {'inventoryId': car['id'], 'quantity': qty, 'travelDate': None, 'nights': None, 'rate': rate})
st, r = q(None)
check('a service must be chosen', st == 400 and 'Choose a service' in r['message'], r)
st, r = q({'optionId': 'lhr-cen', 'guided': False, 'extras': ['assist']})
check('quote: Heathrow -> Central London + meet & assist = (85+25) x 1.1', st == 200 and near(r['unitPrice'], 121) and r['nights'] == 1, r)
st, r = q({'optionId': 'windsor', 'guided': True, 'extras': []}, 2)
check('quote: Windsor guided, 2 cars', st == 200 and near(r['total'], 704), r)
check('guided not offered on a transfer', q({'optionId': 'lhr-cen', 'guided': True, 'extras': []})[0] == 400)
check('unknown extra rejected', q({'optionId': 'lhr-cen', 'guided': False, 'extras': ['nope']})[0] == 400)
check('more cars than available rejected', q({'optionId': 'lhr-cen', 'guided': False, 'extras': []}, 9)[0] == 400)

# ---- booking (a transfer needs the journey) ----
import datetime as _dt
TRIP = {'return': False, 'pickupAt': (_dt.date.today() + _dt.timedelta(days=10)).isoformat() + 'T09:30', 'flightNumber': 'BA 256', 'adults': 1, 'children': 0, 'infants': 0, 'bags': 1,
        'pickupAddress': 'Terminal 5', 'dropAddress': '10 Baker Street', 'returnAt': None, 'returnFlightNumber': None, 'reverse': False}
st, r = call('POST', '/bookings', globe, {'inventoryId': car['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Meera Shah'}], 'customerName': 'Meera Shah',
          'customerPhone': '9000012345', 'notes': None, 'payDirect': True, 'rate': {'optionId': 'lhr-cen', 'guided': False, 'extras': []}})
check('transfer booking without the journey refused', st == 400 and 'pickup' in r['message'].lower(), r)
st, b = call('POST', '/bookings', globe, {'inventoryId': car['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Meera Shah'}],
          'customerName': 'Meera Shah', 'customerPhone': '9000012345', 'notes': 'Flight BA 256 lands 07:30', 'payDirect': True,
          'rate': {'optionId': 'lhr-cen', 'guided': False, 'extras': ['assist', 'tips'], 'trip': TRIP}})
check('booking saves the chosen service and price', st == 200 and near(b['totalAmount'], 132) and 'Heathrow (LHR) → Central London' in (b['serviceDetails'] or '') and '+ Meet & assist' in b['serviceDetails'], b if st != 200 else b['serviceDetails'])
st, sales = call('GET', '/bookings?scope=sales', desert)
items = sales['items'] if isinstance(sales, dict) and 'items' in sales else sales
mine = next((x for x in items if x['reference'] == b['reference']), None) if st == 200 else None
check('seller sees the service on the sale', mine and mine['serviceDetails'] == b['serviceDetails'], mine)

# ---- seller editing ----
st, inv = call('GET', f"/inventory/{car['id']}", desert)
check('seller gets the rate card with own prices', st == 200 and inv['rateCard'] and any(o['price'] == 85 for o in inv['rateCard']['options']), inv if st != 200 else None)
base = {k: inv[k] for k in ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice',
        'visibility', 'bookingMode', 'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent',
        'agentMarkupType', 'agentMarkup', 'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale',
        'advertiseDeal', 'allowPartnerChannels')}
base['selectedAgentIds'] = []
card = inv['rateCard']
card2 = {**card, 'options': card['options'] + [{'id': '', 'group': 'Airport transfer', 'place': 'Gatwick (LGW)', 'title': 'Central London', 'price': 30}]}
st, up = call('PUT', f"/inventory/{car['id']}", desert, {**base, 'rateCard': card2})
check('adding a cheaper service updates the "from" price', st == 200 and up['netPrice'] == 30 and len(up['rateCard']['options']) == len(card['options']) + 1, up if st != 200 else up['netPrice'])
bad = {**card, 'options': [{**card['options'][0], 'price': 0}] + card['options'][1:]}
check('a service needs a price', call('PUT', f"/inventory/{car['id']}", desert, {**base, 'rateCard': bad})[0] == 400)
check('rate card and date-wise rates not together', call('PUT', f"/inventory/{car['id']}", desert, {**base, 'rateCard': card, 'useRateCalendar': True})[0] == 400)

# ---- portal: a supplier's car on Wanderlust's website (traveller, B2C) ----
req = {**base, 'title': 'Innova Crysta | Goa transfers', 'origin': 'Goa', 'currency': 'INR', 'totalQuantity': 4, 'allMarkets': True, 'markets': [], 'visibility': 'Marketplace',
       'allowPartnerChannels': True, 'agentMarkupType': 'Fixed', 'agentMarkup': 0, 'handshakeMarkupType': 'Percent', 'handshakeMarkup': 5, 'openMarkupType': 'Percent', 'openMarkup': 10,
       'attributes': {'vehicleType': 'MUV', 'model': 'Toyota Innova Crysta'},
       'rateCard': {'options': [{'id': 'goi-n', 'group': 'Airport transfer', 'place': 'Goa (GOI)', 'title': 'North Goa', 'price': 2200},
                                {'id': 'day', 'group': 'Hourly hire', 'title': 'Full day', 'price': 3500, 'hours': 8, 'km': 80}],
                    'extras': [{'id': 'seat', 'label': 'Child seat', 'price': 300}]}}
st, goa = call('POST', '/inventory', sky, req)
check('second seller creates a car with a rate card', st in (200, 201) and goa['netPrice'] == 2200, goa)
st, item = call('GET', f"/sites/wanderlust/catalog/{goa['id']}")
po = {o['id']: o for o in item['rateCard']['options']} if st == 200 and item.get('rateCard') else {}
check('portal shows the rate card at portal prices', st == 200 and po and po['goi-n']['price'] > 2200, item if st != 200 else po)
st, pq = call('POST', '/sites/wanderlust/quote', None, {'inventoryId': goa['id'], 'quantity': 1, 'travelDate': None, 'nights': None, 'rate': {'optionId': 'goi-n', 'guided': False, 'extras': []}})
check('portal quote matches the shown service price', st == 200 and near(pq['unitPrice'], po['goi-n']['price']), (pq, po.get('goi-n')))
st, o = call('POST', '/sites/wanderlust/orders', None, {'inventoryId': goa['id'], 'quantity': 1, 'travelDate': None, 'nights': None, 'travellers': [{'name': 'Asha Rao'}],
         'customerName': 'Asha Rao', 'customerEmail': 'asha@example.com', 'customerPhone': '9000011111', 'notes': None, 'rate': {'optionId': 'goi-n', 'guided': False, 'extras': ['seat'], 'trip': {**TRIP, 'flightNumber': '6E 331', 'pickupAddress': None, 'dropAddress': 'Baga beach hotel'}}})
check('portal order carries the service', st == 200 and 'North Goa' in (o['serviceDetails'] or '') and 'Child seat' in o['serviceDetails'], o)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
