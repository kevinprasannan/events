"""Travellers' documents by product (owner, 26 Nov 2026): default rules per product, ID types by the buyer's market, the seller's own setting
per listing, upload later (due date, to-do, reminders), masked Aadhaar only, older Passport / PAN uploads, visa stays passport required.
Run on an API with sample data (SampleData__Auto=true): python tests/api/docrulescheck.py [base, default http://localhost:5082]
"""
import datetime as dt, json, sys, urllib.request as u, urllib.error, uuid
sys.stdout.reconfigure(encoding='utf-8')
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:5082') + '/api'
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'
fails = []


def call(m, p, t=None, b=None, raw=None, ctype='application/json'):
    r = u.Request(B + p, method=m, data=raw if raw is not None else (json.dumps(b).encode() if b is not None else None), headers={'Content-Type': ctype, **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); ct = res.headers.get('Content-Type', '')
            return res.status, (json.loads(body) if body and 'json' in ct else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def up(t, bid, fields, name='p.pdf'):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: application/pdf\r\n\r\n'.encode() + PDF + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', f'/bookings/{bid}/traveller-docs', t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:400]}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def notes(t): return call('GET', '/notifications?take=100', t)[1]['items']


seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
desert = login('desert@demo.m4t'); getaways = login('getaways@demo.m4t')
mine = [i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['title'].startswith('ALL')]
def item(t, iid): return call('GET', f'/marketplace/{iid}', t)[1]
def first(cat, pred=lambda x: True): return next((i for i in mine if i['category'] == cat and pred(i)), None)

# ---- 1. Rules per product ----
visa = first('Visa'); d = item(buyer, visa['id'])['docs']
check('visa: passport front + back required', d['need'] == 'passport' and d['mode'] == 'required' and d['required'] and [t['code'] for t in d['types']] == ['Passport'] and d['types'][0]['backRequired'], d)
hols = [i for i in mine if i['category'] == 'Holidays']
hol = next((h for h in hols if item(buyer, h['id'])['docs']['international']), None)
if hol:
    d = item(buyer, hol['id'])['docs']
    check(f"international holiday ({hol['title'][:40]}): passport asked", d['need'] == 'passport' and 'International trip' in d['reason'], d)
else: check('an international holiday exists', False, [(h['title'], h.get('destination')) for h in hols])
fls = [(f, item(buyer, f['id'])['docs']) for f in mine if f['category'] == 'Airline']
for f, d in fls:
    check(f"flight {f.get('origin')} → {f.get('destination')}: {'passport (international)' if d['international'] else 'any ID (domestic)'}", d['need'] == ('passport' if d['international'] else 'anyId'), d)
check('at least one international flight', any(d['international'] for _, d in fls), [(f.get('origin'), f.get('destination')) for f, _ in fls])
bus = first('Bus'); d = item(buyer, bus['id'])['docs']
check('domestic bus: any ID, optional', d['need'] == 'anyId' and d['mode'] == 'optional' and not d['required'] and 'Any government ID (optional)' in d['reason'], d)
codes = [t['code'] for t in d['types']]
check('IN buyer: Passport, Aadhaar, PAN, Driving licence, Voter ID', codes == ['Passport', 'Aadhaar', 'PanCard', 'DrivingLicence', 'VoterId'], codes)
aad = next(t for t in d['types'] if t['code'] == 'Aadhaar')
check('Aadhaar: masked only note, front + back', 'Masked' in (aad.get('note') or '') and aad['backRequired'], aad)
for cat in ('Activity', 'Sightseeing', 'Car', 'Insurance', 'Rail', 'Mice', 'Event'):
    x = first(cat)
    if x:
        d = item(buyer, x['id'])['docs']; check(f'{cat}: no documents', d['need'] == 'none' and d['types'] == [], d)
for cat in ('Hotel', 'Helicopter', 'Charter'):
    x = first(cat)
    if x:
        d = item(buyer, x['id'])['docs']; check(f'{cat}: any ID optional', d['need'] == 'anyId' and not d['required'], d)

# ---- 2. ID types by the buyer's market (AE, US) ----
def any_visible(t):
    for cat in ('Hotel', 'Bus', 'Charter', 'Helicopter'):
        st, r = call('GET', f'/marketplace?category={cat}&pageSize=10', t)
        items = r.get('items') if isinstance(r, dict) else r
        for x in items or []:
            dd = item(t, x['id']).get('docs')
            if dd and dd['need'] == 'anyId': return dd
    return None
d = any_visible(desert); check('AE buyer: Passport, Emirates ID', d and [t['code'] for t in d['types']] == ['Passport', 'EmiratesId'], d)
d = any_visible(getaways); check("US buyer: Passport, Driver's licence", d and [t['code'] for t in d['types']] == ['Passport', 'DrivingLicence'] and d['types'][1]['label'] == "Driver's licence", d)

# ---- 3. Seller's own setting ----
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels',
        'useRateCalendar', 'package', 'bus', 'visa', 'cruise', 'event', 'hotel', 'rateCard', 'fareBuckets', 'purchaseCost')
def save_rule(iid, rule):
    f = call('GET', f'/inventory/{iid}', seller)[1]
    body = {k: f[k] for k in KEYS if k in f}; body['selectedAgentIds'] = f.get('selectedAgentIds') or []
    attrs = dict(body.get('attributes') or {})
    if rule is None: attrs.pop('docRule', None)
    else: attrs['docRule'] = json.dumps(rule)
    body['attributes'] = attrs
    return call('PUT', f'/inventory/{iid}', seller, body)
st, r = save_rule(bus['id'], {'need': 'passport', 'mode': 'later', 'daysBefore': 5})
check('seller saves "Passport, upload later, 5 days" on the bus', st == 200, r)
d = item(buyer, bus['id'])['docs']
check('the bus now asks a passport, upload later, 5 days (seller)', d['need'] == 'passport' and d['mode'] == 'later' and d['daysBefore'] == 5 and d['source'] == 'seller' and d['defaultNeed'] == 'anyId', d)
st, r = save_rule(visa['id'], {'need': 'none', 'mode': 'optional'})
d = item(buyer, visa['id'])['docs']
check('visa listing cannot go below passport required', st == 200 and d['need'] == 'passport' and d['required'], (st, d))
st, prev = call('POST', '/doc-rules/preview', seller, {'category': 'Holidays', 'origin': 'Chennai', 'destination': 'Bali', 'packageType': None, 'places': ['Bali']})
check('listing form preview: Chennai → Bali holiday = passport (international)', st == 200 and prev['need'] == 'passport' and prev['international'], prev)
st, prev = call('POST', '/doc-rules/preview', seller, {'category': 'Activity', 'origin': 'Goa'})
check('listing form preview: activity = none', st == 200 and prev['need'] == 'none', prev)

# ---- 4. Upload-later booking ----
f = call('GET', f"/inventory/{bus['id']}", seller)[1]
today = dt.date.today()
start = (f.get('startDate') or '')[:10]
travel = max(today + dt.timedelta(days=12), dt.date.fromisoformat(start) if start else today)
taken = set(); st, b = 0, None
for k in range(40):
    s = next((s['id'] for s in f['bus']['seats'] if not s.get('blocked') and not s.get('ladies') and s['id'] not in taken), None); taken.add(s)
    body = {'inventoryId': bus['id'], 'quantity': 1, 'travelDate': travel.isoformat(), 'travellers': [{'name': 'Asha Nair', 'age': 30, 'gender': 'Female'}],
            'rate': {'optionId': '', 'bus': {'seats': [s], 'boardingId': (f['bus'].get('boarding') or [{}])[0].get('id'), 'droppingId': (f['bus'].get('dropping') or [{}])[0].get('id')}},
            'customerName': 'Asha Nair', 'customerPhone': '+91 90000 00002', 'payDirect': False}
    st, b = call('POST', '/bookings', buyer, body)
    if st == 200 or 'seat' not in json.dumps(b).lower(): break
check('upload-later booking placed without documents', st == 200, b)
st, docs = call('GET', f"/bookings/{b['id']}/traveller-docs", buyer)
due = (travel - dt.timedelta(days=5)).isoformat()
check(f'documents due by {due}, 1 traveller missing', st == 200 and (docs.get('dueBy') or '')[:10] == due and docs['missing'] == 1 and docs['rule']['mode'] == 'later', docs)
st, sd = call('GET', f"/bookings/{b['id']}/traveller-docs", seller)
check('seller sees "documents missing" (isSeller, missing 1)', st == 200 and sd['isSeller'] and sd['missing'] == 1, sd)
todo = call('GET', '/todo', buyer)[1]
ti = next((x for x in todo['items'] if x['key'] == f"docs:{b['id']}"), None)
check("buyer's to-do: upload travellers' documents by the due date", ti and b['reference'] in ti['action'] and 'Upload travellers' in ti['action'], [x['key'] for x in todo['items']][:20])
def doc_notes(t, ref): return [x for x in notes(t) if ref in x.get('title', '') and 'ocuments' in x.get('title', '')]
st, r = call('POST', f"/admin/docs-due/run?at={(travel - dt.timedelta(days=7)).isoformat()}", admin)
check('reminder 3 days before the due date', st == 200 and r['sent'] >= 1 and len(doc_notes(buyer, b['reference'])) == 1, (r, doc_notes(buyer, b['reference'])))
call('POST', f"/admin/docs-due/run?at={(travel - dt.timedelta(days=7)).isoformat()}", admin)
check('… sent once only', len(doc_notes(buyer, b['reference'])) == 1)
call('POST', f"/admin/docs-due/run?at={due}", admin)
check('reminder on the due date', any('due today' in x['title'] for x in doc_notes(buyer, b['reference'])))
call('POST', f"/admin/docs-due/run?at={(travel - dt.timedelta(days=4)).isoformat()}", admin)
check('overdue: seller told documents are missing', any('Documents missing' in x['title'] for x in doc_notes(seller, b['reference'])))

# ---- 5. Uploads: Aadhaar masked only, passport completes ----
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Aadhaar', 'part': 'Front'})
check('Aadhaar refused without the masked tick', st == 400 and 'masked' in json.dumps(r).lower(), r)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Aadhaar', 'part': 'Front', 'masked': 'true'})
check('masked Aadhaar accepted', st == 200, r)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'DrivingLicence', 'part': 'Front'})
check('driving licence accepted', st == 200, r)
up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Passport', 'part': 'Front'}); up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Passport', 'part': 'Back'})
docs = call('GET', f"/bookings/{b['id']}/traveller-docs", buyer)[1]
check('passport front + back → nothing missing', docs['missing'] == 0 and docs['travellers'][0]['complete'], docs)
todo = call('GET', '/todo', buyer)[1]
check('… and the to-do item is gone', not any(x['key'] == f"docs:{b['id']}" for x in todo['items']))
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'PanCard', 'part': 'Front'})
check('older PAN card upload still works', st == 200, r)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Other', 'part': 'Ration card'})
check('older "Other" document with its name still works', st == 200, r)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Weird', 'part': 'Front'})
check('unknown document type refused', st == 400, r)

# ---- 6. Back to the default ----
save_rule(bus['id'], None)
d = item(buyer, bus['id'])['docs']
check('seller back to product default: any ID optional', d['need'] == 'anyId' and d['source'] == 'default', d)
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
