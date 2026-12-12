"""Travel insurance and rail passes (owner, 25 Nov 2026: "travel insurance, holiday insurance, Euro rail"; chose plans from licensed
agencies only (IRDAI / POSP, verified by MP4 admin), "Add travel insurance" at booking, one Rail category for passes, no IRCTC).
Insurance is priced per traveller by trip length × age, rail per pass option × traveller type, each at the buyer's level; buyers never see
the seller's base table. Run on a normally started API with sample data: python tests/api/insurancerailcheck.py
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

seller = login('test.premiumplusapi@test.m4t'); hs = login('test.basic@test.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
inv = call('GET', '/inventory', seller)[1]
ins = next((i for i in inv if i['category'] == 'Insurance' and 'Travel Shield' in i['title']), None)
rail = next((i for i in inv if i['category'] == 'Rail' and 'Eurail' in i['title']), None)
check('sample insurance plan and rail pass exist', ins and rail, [i['title'] for i in inv if i['category'] in ('Insurance', 'Rail')])
check('insurance "from" price = the lowest price in the table (520)', ins and ins['netPrice'] == 520, ins and ins['netPrice'])

st, mi = call('GET', f"/marketplace/{ins['id']}", hs)
attrs = mi.get('attributes') or {}
check("buyer: sees the price table at their level, never the seller's base table", st == 200 and 'insuranceRates' not in attrs and 'insuranceTable' in attrs, list(attrs.keys()))
tbl = attrs.get('insuranceTable') or {}
cell = tbl.get('prices', [[None, None]])[1][0] if tbl else None
check('buyer price for 8-15 days, age ≤40 is above the base 760 (handshake markup)', cell and cell > 760, cell)
day = (dt.date.today() + dt.timedelta(days=30)).isoformat()
def quote(t, listing, qty, rate):
    return call('POST', '/marketplace/quote', t, {'inventoryId': listing, 'quantity': qty, 'travelDate': day, 'nights': None, 'rate': rate})
st, q = quote(hs, ins['id'], 2, {'optionId': 'ins', 'insurance': {'days': 10, 'ages': [35, 65]}})
row = tbl['prices'][1]
check('quote: 10 days, ages 35 + 65 = the two cells of the table', st == 200 and abs(q['total'] - (row[0] + row[2])) < 1.01, (st, q, row))
st, q = quote(hs, ins['id'], 1, {'optionId': 'ins', 'insurance': {'days': 10, 'ages': [85]}})
check('age 85 is not covered: refused with the reason', st == 400 and 'aged 85' in json.dumps(q), (st, q))
st, q = quote(hs, ins['id'], 1, {'optionId': 'ins', 'insurance': {'days': 200, 'ages': [30]}})
check('200 days is beyond the plan: refused', st == 400 and '180 days' in json.dumps(q), (st, q))
st, q = quote(hs, ins['id'], 1, {'optionId': 'ins', 'insurance': {'days': 100, 'ages': [72]}})
check('a 0 in the table = not covered (100 days at 72)', st == 400, (st, q))
st, b = call('POST', '/bookings', hs, {'inventoryId': ins['id'], 'quantity': 2, 'travelDate': day, 'travellers': [{'name': 'Ravi Kumar', 'age': 35}, {'name': 'Leela Kumar', 'age': 65}],
                                      'customerName': 'Ravi Kumar', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False, 'rate': {'optionId': 'ins', 'insurance': {'days': 10, 'ages': [35, 65]}}})
check('handshake buyer books 2 travellers: confirmed on credit, details on the booking', st == 200 and b['status'] == 'Confirmed' and 'ages 35, 65' in (b.get('serviceDetails') or ''), (st, b if st != 200 else b.get('serviceDetails')))

st, qs = call('GET', '/insurance/quotes?days=10&ages=35,65', hs)
check('"Add travel insurance": the plans this buyer can book, priced for the trip, cheapest first', st == 200 and len(qs) >= 2 and qs[0]['total'] <= qs[-1]['total'] and any('Travel Shield' in x['title'] for x in qs), (st, qs))

st, mr = call('GET', f"/marketplace/{rail['id']}", hs)
rp = (mr.get('attributes') or {}).get('railPrices') or []
g4 = next((o for o in rp if o['id'] == 'g4-2'), None)
check('rail: buyer sees the pass options at their level (child free stays 0)', g4 and g4['adult'] > 23000 and g4['child'] == 0 and 'railOptions' not in (mr.get('attributes') or {}), g4)
st, q = quote(hs, rail['id'], 3, {'optionId': 'rail', 'rail': {'optionId': 'g4-2', 'adults': 2, 'youths': 0, 'seniors': 0, 'children': 1}})
check('rail quote: 2 adults + 1 child on "4 days in 1 month"', st == 200 and abs(q['total'] - 2 * g4['adult']) < 1.01, (st, q, g4))
st, q = quote(hs, rail['id'], 2, {'optionId': 'rail', 'rail': {'optionId': 'nope', 'adults': 2}})
check('an unknown pass option is refused', st == 400, (st, q))

# Licence: no licence → no insurance listing; unverified → not visible to others; verified → visible
coastal = login('coastal@demo.m4t')
body = {'category': 'Insurance', 'title': 'Coastal Travel Cover', 'description': 'Single trip cover', 'origin': None, 'destination': 'Asia (excl. Japan)', 'startDate': dt.date.today().isoformat(),
        'endDate': (dt.date.today() + dt.timedelta(days=365)).isoformat(), 'totalQuantity': 500, 'unit': 'traveller', 'currency': 'INR', 'netPrice': 0, 'visibility': 'Marketplace', 'bookingMode': 'RequestOnly',
        'apiDistribution': False, 'status': 'Active', 'attributes': {'insurer': 'Demo Assure', 'insuranceRates': json.dumps({'dayBands': [7, 30], 'ageBands': [60, 80], 'prices': [[400, 900], [800, 1800]]})},
        'images': [], 'selectedAgentIds': [], 'agentMarkupType': 'Fixed', 'agentMarkup': 0, 'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 0, 'openMarkupType': 'Percent', 'openMarkup': 10, 'allMarkets': True, 'markets': []}
st, r = call('POST', '/inventory', coastal, body)
check('without a licence an agency cannot list insurance', st == 400 and 'licence' in json.dumps(r).lower(), (st, r))
st, r = call('PUT', '/account/insurance-licence', coastal, {'number': 'IRDAI/CA/0123', 'type': 'IRDAI corporate agent', 'insurer': 'Demo Assure'})
check('agency enters its licence (waiting for MP4)', st == 200 and r['number'] == 'IRDAI/CA/0123' and r['verifiedAt'] is None, (st, r))
st, newi = call('POST', '/inventory', coastal, body)
check('with a licence the plan is saved, "from" price 400', st in (200, 201) and newi['netPrice'] == 400, (st, newi))
globe = login('globe@demo.m4t')
check('not verified yet: other agents cannot see it', call('GET', f"/marketplace/{newi['id']}", globe)[0] in (403, 404))
lst = call('GET', '/admin/insurance-licences', admin)[1]
row = next((x for x in lst if x['agency'] and 'Coastal' in x['agency']), None)
check('admin lists licences to verify (not verified first)', row and row['verifiedAt'] is None and row['plans'] >= 1, row)
check('admin must give a reason to refuse', call('POST', f"/admin/insurance-licences/{row['userId']}", admin, {'verify': False, 'note': ''})[0] == 400)
st, r = call('POST', f"/admin/insurance-licences/{row['userId']}", admin, {'verify': True, 'note': None})
check('admin verifies → other agents see the plan', st == 200 and call('GET', f"/marketplace/{newi['id']}", globe)[0] == 200, (st, r))
st, r = call('PUT', '/account/insurance-licence', coastal, {'number': 'IRDAI/CA/9999', 'type': 'IRDAI corporate agent', 'insurer': None})
check('a new licence number needs verifying again (hidden meanwhile)', st == 200 and r['verifiedAt'] is None and call('GET', f"/marketplace/{newi['id']}", globe)[0] in (403, 404), (st, r))
check('agencies cannot use the admin calls', call('GET', '/admin/insurance-licences', coastal)[0] == 403)
call('DELETE', f"/inventory/{newi['id']}", coastal)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
