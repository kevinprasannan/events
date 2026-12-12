"""Buying and selling on every product (owner, 25 Nov 2026: "just go with the buying selling today discussed: own inventory booking, handshake
with credit amount; hope it's for all the products"). For each of the "ALL - ..." listings of Test Agency - Premium Plus API (all 16
categories, Online / Request only / Offline) four bookings are made:
  1. the seller itself (own stock, walk-in customer): confirmed at once, in-house, nothing to pay;
  2. the handshake buyer (Test Agency - Basic, credit): Online = confirmed at once on credit; Offline / Request only = on credit, seller confirms;
  3. an unknown agent (no handshake): a request, paid separately;
  4. the handshake buyer with too little credit: a request (not refused), paid separately once the seller accepts; credit not charged.
Run on a normally started API with sample data: python tests/api/buysellcheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', 'X-M4T-Own': '1', **({'Authorization': 'Bearer ' + t} if t else {})}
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

seller = login('test.premiumplusapi@test.m4t'); hs = login('test.basic@test.m4t'); stranger = login('test.premiumplus@test.m4t')
today = dt.date.today()
listings = [i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['title'].startswith('ALL')]
conn = next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['buyer']['agencyName'] == 'Test Agency - Basic' and c['status'] == 'Accepted')

def day_of(f):
    """A bookable date for the listing (first open calendar date, else the start date or a few days ahead)."""
    if f['useRateCalendar']:
        rates = call('GET', f"/inventory/{f['id']}/rates?from={today.isoformat()}&to={(today + dt.timedelta(days=120)).isoformat()}", seller)[1]
        r = next((r for r in rates if not r['isClosed'] and r['availableQuantity'] > 1 and r['date'][:10] > today.isoformat()), None)
        return r['date'][:10] if r else None
    start = (f.get('startDate') or '')[:10]
    d = max(start, (today + dt.timedelta(days=3)).isoformat()) if start else (today + dt.timedelta(days=3)).isoformat()
    end = (f.get('endDate') or '')[:10]
    return start if end and d > end else d

seat_cursor = {}
def request_for(f, d, who):
    """The minimal booking for the product: quantity, travellers and the product's own choice (seat, slot, cabin, room, show...)."""
    qty, rate, nights = 1, None, None
    pax = [{'name': 'Ravi Kumar', 'age': 34, 'gender': 'Male'}]
    pk = f.get('package') or {}
    if f.get('event'):
        ev = f['event']; show = ev['shows'][0]['id']
        stand = next((s for s in ev['sections'] if s['kind'] == 'Standing'), None)
        rate = {'optionId': '', 'event': {'showId': show, 'seats': None, 'standing': {stand['id']: 1}}}
    elif f.get('cruise'):
        cr = f['cruise']; sail = cr['sailings'][0]
        cab = cr['cabins'][min(len(cr['cabins']) - 1, len(seat_cursor.setdefault(f['id'], [])))]['id']; seat_cursor[f['id']].append(cab)
        rate = {'optionId': '', 'cruise': {'sailingId': sail['id'], 'rooms': [{'cabinId': cab, 'adults': 2, 'children': 0}]}}
        qty, d = 1, sail['date'][:10] if sail.get('date') else d  # quantity = cabins
        pax = [{'name': 'Ravi Kumar', 'age': 34, 'gender': 'Male'}, {'name': 'Meera Kumar', 'age': 31, 'gender': 'Female'}]
    elif f.get('bus'):
        used = seat_cursor.setdefault(f['id'], [])
        seat = next(s['id'] for s in f['bus']['seats'] if not s.get('blocked') and not s.get('ladies') and s['id'] not in used); used.append(seat)
        bus = f['bus']
        rate = {'optionId': '', 'bus': {'seats': [seat], 'boardingId': (bus.get('boarding') or [{}])[0].get('id'), 'droppingId': (bus.get('dropping') or [{}])[0].get('id')}}
    elif pk.get('slots'):
        tickets = {t['id']: 1 for t in (pk.get('tickets') or [])[:1]}
        rate = {'optionId': '', 'tour': {'slotId': pk['slots'][0]['id'], 'tickets': tickets or None}}
    elif f.get('visa'):
        rate = {'optionId': '', 'visa': {'adults': 1, 'children': 0, 'express': False}}
    elif f.get('hotel'):
        rate = {'optionId': '', 'hotel': {'rooms': [{'adults': 2, 'childBed': 0, 'childNoBed': 0}]}}; nights = 1
    elif f['category'] == 'Holidays' and pk.get('fares'):
        rate = {'optionId': '', 'package': {'twin': 2, 'single': 0, 'triple': 0, 'childBed': 0, 'childNoBed': 0, 'infant': 0}}; qty = 2
        pax = [{'name': 'Ravi Kumar', 'age': 34, 'gender': 'Male'}, {'name': 'Meera Kumar', 'age': 31, 'gender': 'Female'}]
    elif f['category'] == 'Insurance' and (f.get('attributes') or {}).get('insuranceRates'):
        rate = {'optionId': 'ins', 'insurance': {'days': 10, 'ages': [34]}}
    elif f['category'] == 'Rail' and (f.get('attributes') or {}).get('railOptions'):
        opts = json.loads(f['attributes']['railOptions']) if isinstance(f['attributes']['railOptions'], str) else f['attributes']['railOptions']
        rate = {'optionId': 'rail', 'rail': {'optionId': opts[0]['id'], 'adults': 1, 'youths': 0, 'seniors': 0, 'children': 0}}
    elif f['category'] == 'Charter':
        terms = (f.get('attributes') or {}).get('charter') or '{}'
        terms = json.loads(terms) if isinstance(terms, str) else terms
        rate = {'optionId': 'charter', 'charter': {'units': terms.get('minUnits', 1), 'guests': 1, 'extras': []}}
    elif f['category'] == 'Mice':
        qty = int((f.get('attributes') or {}).get('minGroup') or 1)  # per delegate, at least the minimum group
    elif f.get('rateCard'):
        opt = next((o for o in f['rateCard']['options'] if o.get('group') == 'Hourly hire'), f['rateCard']['options'][0])
        rate = {'optionId': opt['id']}
    elif f['category'] == 'Hotel':
        nights = 1
    return {'inventoryId': f['id'], 'quantity': qty, 'travelDate': d, 'nights': nights, 'travellers': pax, 'rate': rate,
            'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False}

def book(t, body):
    return call('POST', '/bookings', t, body)

def used_credit():
    return next(c for c in call('GET', '/connections?role=buyers', seller)[1] if c['id'] == conn['id'])['creditUsed']

KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels',
        'useRateCalendar', 'package', 'bus', 'visa', 'cruise', 'event', 'hotel', 'rateCard', 'fareBuckets', 'purchaseCost')
# Room on the credit for the first product too (MICE groups are large).
call('PUT', f"/connections/{conn['id']}/terms", seller, {'markupType': conn['markupType'], 'markupValue': conn['markupValue'], 'creditLimit': used_credit() + 5_000_000})
for i in listings:
    f = call('GET', f"/inventory/{i['id']}", seller)[1]
    # Small stock (e.g. 3 cars): the seller adds a few so all four bookings fit (the sold-out refusal itself is correct).
    if not f['useRateCalendar'] and not f.get('event') and not f.get('cruise') and not f.get('fareBuckets') and f['availableQuantity'] < 8:
        body = {k: f[k] for k in KEYS if k in f}; body.update({'selectedAgentIds': [], 'totalQuantity': f['totalQuantity'] + 10})
        call('PUT', f"/inventory/{f['id']}", seller, body)
        f = call('GET', f"/inventory/{i['id']}", seller)[1]
    name = f"{f['category']} · {f['bookingMode']} · {f['title'][6:40]}"
    d = day_of(f)
    if not d: check(f'{name}: has a bookable date', False, 'no open date'); continue
    # 1. seller's own booking
    st, b = book(seller, request_for(f, d, 'seller'))
    check(f'{name}: seller books own stock → confirmed, in-house', st == 200 and b['status'] == 'Confirmed' and b['paymentMethod'] == 'InHouse', (st, b if st != 200 else (b['status'], b['paymentMethod'])))
    # 2. handshake buyer on credit
    before = used_credit()
    st, b = book(hs, request_for(f, d, 'hs'))
    want = 'Confirmed' if f['bookingMode'] == 'Online' else 'Pending'
    check(f'{name}: handshake buyer → on credit, {"confirmed at once" if want == "Confirmed" else "seller confirms"}', st == 200 and b['paymentMethod'] == 'Credit' and b['status'] == want and used_credit() > before,
          (st, b if st != 200 else (b['status'], b['paymentMethod'])))
    # 3. unknown agent
    st, b = book(stranger, request_for(f, d, 'stranger'))
    check(f'{name}: unknown agent → request, paid separately', st == 200 and b['paymentMethod'] == 'Direct' and b['status'] in ('Pending', 'Confirmed'), (st, b if st != 200 else (b['status'], b['paymentMethod'])))
    # 4. handshake buyer, not enough credit
    call('PUT', f"/connections/{conn['id']}/terms", seller, {'markupType': conn['markupType'], 'markupValue': conn['markupValue'], 'creditLimit': max(0, used_credit())})
    before = used_credit()
    st, b = book(hs, request_for(f, d, 'hs-low'))
    check(f'{name}: handshake buyer without enough credit → request (not refused), credit untouched', st == 200 and b['status'] == 'Pending' and b['paymentMethod'] == 'Direct' and b.get('overCredit') and used_credit() == before,
          (st, b if st != 200 else (b['status'], b['paymentMethod'], b.get('overCredit'))))
    call('PUT', f"/connections/{conn['id']}/terms", seller, {'markupType': conn['markupType'], 'markupValue': conn['markupValue'], 'creditLimit': used_credit() + 5_000_000})  # room for the next product (MICE groups are large)

call('PUT', f"/connections/{conn['id']}/terms", seller, {'markupType': conn['markupType'], 'markupValue': conn['markupValue'], 'creditLimit': conn['creditLimit']})
cats = sorted({i['category'] for i in listings})
check(f'covered all 16 products ({len(listings)} listings: {", ".join(cats)})', len(cats) == 16, cats)
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
