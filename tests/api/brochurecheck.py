"""Brochures (owner, 27 Nov 2026: holidays / sightseeing / activities brochures; sellers + buyers with their own branding, the agency's price
choice + markup, full brochure / flyer / catalogue, share link with an enquiry form = CRM lead). Run on a normally started API with sample data:
python tests/api/brochurecheck.py [base, default http://127.0.0.1:5082]
"""
import json, sys, urllib.request as u, urllib.error, math
sys.stdout.reconfigure(encoding='utf-8')
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5082') + '/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:600]}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')

# ---- 1. which listings ----
st, own = call('GET', '/brochures/listings', seller)
check('seller: its own holidays / sightseeing / activities to choose from', st == 200 and any(l['own'] for l in own) and all(l['category'] in ('Holidays', 'Sightseeing', 'Activity') for l in own), (st, own and own[:3]))
st, mine = call('GET', '/brochures/listings', buyer)
theirs = [l for l in mine if not l['own']]
check('buyer: the handshake supplier\'s trips it can book', st == 200 and len(theirs) > 0, (st, mine and mine[:3]))
hol = next((l for l in theirs if l['category'] == 'Holidays'), theirs[0])
tours = [l for l in theirs if l['category'] in ('Sightseeing', 'Activity')][:2]

# ---- 2. full brochure: content, price + markup, no supplier ----
req = {'kind': 'Full', 'title': 'Kerala with Test Agency', 'subtitle': None, 'intro': 'Hand-picked for you.', 'inventoryIds': [hol['id']], 'priceMode': 'Exact',
       'markupPercent': 10, 'markupAmount': 500, 'theme': '#0f766e', 'coverImage': None, 'footer': None}
st, v = call('POST', '/brochures/preview', buyer, req)
it = v['items'][0] if st == 200 and v['items'] else {}
check('preview: the trip with its overview / days / facts', st == 200 and it.get('title') == hol['title'] and (it.get('overview') or it.get('days')), (st, v))
want = math.ceil(hol['price'] * 1.10 + 500) if hol['price'] else None
check(f"price = buyer's price × 1.10 + 500, rounded up ({want})", it.get('price') == want, (it.get('price'), hol['price']))
text = json.dumps(v)
check("the agency's own brand, the supplier is never named", v['brand']['name'] and 'Premium Plus API' not in text and (hol['supplier'] or 'zzz') not in text, v['brand'])
check('theme colour kept', v['theme'] == '#0f766e', v['theme'])
st, r = call('POST', '/brochures/preview', buyer, {**req, 'priceMode': 'None'})
check('"No price" shows no price', st == 200 and r['items'][0]['price'] is None)

st, r = call('POST', '/brochures', buyer, {**req, 'inventoryIds': [hol['id'], tours[0]['id']] if tours else [hol['id'], hol['id'] + 99999]})
check('a full brochure is one trip only', st == 400, (st, r))
st, r = call('POST', '/brochures', buyer, {**req, 'inventoryIds': [own[0]['id'] + 1000000]})
check('an unknown / not-shared listing is refused', st == 400, (st, r))
st, saved = call('POST', '/brochures', buyer, req)
check('saved with a share token', st == 200 and saved['token'] and len(saved['token']) == 10, (st, saved))
st, s2 = call('GET', f"/brochures/{saved['id']}/settings", buyer)
check('the editor gets its markup back', st == 200 and s2['markupPercent'] == 10 and s2['markupAmount'] == 500, s2)
st, _ = call('GET', f"/brochures/{saved['id']}", seller)
check("another agency can't open it", st == 404, st)

# ---- 3. public page + enquiry ----
st, pub = call('GET', f"/public/brochures/{saved['token']}")
check('public page (no login): the brochure, no markup numbers', st == 200 and pub['title'] == 'Kerala with Test Agency' and 'markup' not in json.dumps(pub).lower() and pub['id'] is None, (st, pub and pub.keys()))
st, r = call('POST', f"/public/brochures/{saved['token']}/enquiry", None, {'name': 'Ravi Kumar', 'phone': '9000012345', 'email': None, 'inventoryId': hol['id'], 'travelDate': None, 'pax': 2, 'message': 'Is December OK?'})
check('enquiry accepted', st == 200, (st, r))
st, r = call('POST', f"/public/brochures/{saved['token']}/enquiry", None, {'name': 'X', 'phone': None, 'email': None, 'inventoryId': None, 'travelDate': None, 'pax': None, 'message': None})
check('enquiry needs a phone or email', st == 400, (st, r))
st, leads = call('GET', '/crm/leads?q=Ravi%20Kumar', buyer)
items = leads if isinstance(leads, list) else (leads or {}).get('items', [])
check('the enquiry is a CRM lead "Brochure enquiry: …" with source Brochure', st == 200 and any('Brochure enquiry' in (l.get('title') or '') and l.get('source') == 'Brochure' for l in items), (st, str(leads)[:400]))
st, rows = call('GET', '/brochures', buyer)
row = next((x for x in rows if x['id'] == saved['id']), None)
check('list: 1 view, 1 enquiry', row and row['views'] >= 1 and row['enquiries'] == 1, row)

# ---- 4. flyer + catalogue ----
st, r = call('POST', '/brochures', seller, {**req, 'kind': 'Flyer', 'title': 'Flyer', 'inventoryIds': [own[0]['id']], 'priceMode': 'From', 'markupPercent': 0, 'markupAmount': 0})
check('flyer of an own listing saved', st == 200, (st, r))
ids = [l['id'] for l in own[:3]]
st, cat = call('POST', '/brochures/preview', seller, {**req, 'kind': 'Catalogue', 'title': 'Our collection', 'inventoryIds': ids})
check(f'catalogue of {len(ids)} trips in the chosen order', st == 200 and [x['id'] for x in cat['items']] == ids, (st, cat and [x['id'] for x in cat['items']]))

# ---- 5. delete ----
st, _ = call('DELETE', f"/brochures/{saved['id']}", buyer)
st2, _ = call('GET', f"/public/brochures/{saved['token']}")
check('deleted: the link stops working', st == 200 and st2 == 404, (st, st2))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
