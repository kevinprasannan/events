"""Visas: rich visa product (fees per adult / child, express, documents checklist), quote and booking, and the application tracker:
documents per applicant (private), review, status steps with a timeline, e-visa file, rejection, overdue alert, visa desk, seller validation.
Run on fresh demo data with simulated payments: python tests/api/visacheck.py
"""
import json, os, sqlite3, sys, urllib.request as u, urllib.error, uuid
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
DB = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'Marketplace4Travel.Api', 'marketplace4travel.dev.db')
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'
fails = []


def call(m, p, t=None, b=None, raw=None, ctype='application/json'):
    hd = {'Content-Type': ctype, **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=raw if raw is not None else (json.dumps(b).encode() if b is not None else None), headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); ct = res.headers.get('Content-Type', '')
            return res.status, (json.loads(body) if body and 'json' in ct else (ct, body))
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def upload(t, path, fields, content=PDF, name='doc.pdf', ctype='application/pdf'):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', path, t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def near(a, b): return a is not None and abs(a - b) < 0.02
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def notes(t): return [n['title'] for n in call('GET', '/notifications?take=60', t)[1]['items']]


admin = login('admin@marketplace4travel.com', 'Admin@1234')
buyer = login('buyer@demo.m4t'); desert = login('desert@demo.m4t'); globe = login('globe@demo.m4t')

# ---------- Product ----------
items = call('GET', '/marketplace?category=Visa&pageSize=60', buyer)[1]['items']
uae = next(i for i in items if i['title'].startswith('UAE Tourist e-Visa | 30 days'))
sgp = next(i for i in items if i['title'].startswith('Singapore Tourist'))
st, item = call('GET', f"/marketplace/{uae['id']}", buyer)
v = item.get('visa') or {}
check('visa product on the listing: country, type, e-visa, express, 5 documents', v.get('country') == 'United Arab Emirates' and v.get('eVisa') and v.get('express') and v.get('expressDays') == 1 and len(v.get('documents', [])) == 5, v)
check('prices at the buyer level: adult 350 x 1.08, child 330 x 1.08, express +120 x 1.08', near(v['prices']['adult'], 378) and near(v['prices']['child'], 356.4) and near(v['prices']['expressExtra'], 129.6), v.get('prices'))
def rate(a, c, x): return {'optionId': 'visa', 'guided': False, 'extras': [], 'visa': {'adults': a, 'children': c, 'express': x}}
st, q = call('POST', '/marketplace/quote', buyer, {'inventoryId': uae['id'], 'quantity': 3, 'travelDate': None, 'nights': None, 'rate': rate(2, 1, True)})
check('quote: 2 adults + 1 child, express = ((350+120) x 2 + (330+120)) x 1.08', st == 200 and near(q['total'], 1501.2), q)
st, r = call('POST', '/marketplace/quote', buyer, {'inventoryId': uae['id'], 'quantity': 2, 'travelDate': None, 'nights': None, 'rate': rate(2, 1, False)})
check('applicants must match travellers', st == 400 and 'match' in r['message'], r)
st, r = call('POST', '/marketplace/quote', buyer, {'inventoryId': sgp['id'], 'quantity': 1, 'travelDate': None, 'nights': None, 'rate': rate(1, 0, True)})
check('express refused where not offered', st == 400 and 'express' in r['message'].lower(), r)

# ---------- Booking ----------
def book(t, people, x):
    return call('POST', '/bookings', t, {'inventoryId': uae['id'], 'quantity': len(people), 'travelDate': None, 'customerName': people[0], 'customerPhone': '9000000030', 'notes': None,
                                         'payDirect': True, 'travellers': [{'name': n, 'age': 35, 'gender': 'Male', 'documentNumber': 'P1234567'} for n in people], 'rate': rate(len(people), 0, x)})
st, b = book(buyer, ['Ravi Kumar', 'Mala Kumar'], True)
sd = b.get('serviceDetails') or '' if st == 200 else ''
check('visa booked with applicants and express', st == 200 and 'United Arab Emirates Tourist visa' in sd and '2 adult(s)' in sd and 'Express' in sd, (st, sd or b))

# ---------- Tracker ----------
st, t = call('GET', f"/bookings/{b['id']}/visa", buyer)
apps = t['applications'] if st == 200 else []
check('one application per traveller, documents pending, buyer uploads', len(apps) == 2 and apps[0]['travellerName'] == 'Ravi Kumar' and apps[0]['status'] == 'DocumentsPending' and t['canUpload'] and not t['canProcess'], t)
check('missing documents listed (mandatory only)', set(apps[0]['missingDocs']) == {'Passport', 'Photograph', 'Pan card'}, apps[0]['missingDocs'])
check('passport and PAN card need front and back', all(d['frontBack'] for d in t['checklist'] if d['name'] in ('Passport', 'Pan card')), t['checklist'])
check('expected date set from processing time', apps[0]['expectedBy'] is not None, apps[0])
st, ts = call('GET', f"/bookings/{b['id']}/visa", desert)
check('supplier processes it', st == 200 and ts['canProcess'], ts.get('canProcess') if st == 200 else ts)
check('outsiders cannot open the tracker', call('GET', f"/bookings/{b['id']}/visa", globe)[0] == 404, None)
a1, a2 = apps[0]['id'], apps[1]['id']
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Passport'})
check('two-sided document needs the side', st == 400 and 'front or back' in r['message'], r)
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Passport', 'part': 'Front'})
check('buyer uploads the passport front', st == 200, r)
app0 = next(x for x in call('GET', f"/bookings/{b['id']}/visa", buyer)[1]['applications'] if x['id'] == a1)
check('back page still missing', 'Passport (back)' in app0['missingDocs'], app0['missingDocs'])
upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Passport', 'part': 'Back'}, name='passport-back.pdf')
upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Pan card', 'part': 'Front'}, name='pan-front.pdf')
upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Pan card', 'part': 'Back'}, name='pan-back.pdf')
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Other'})
check('other document needs a name', st == 400, r)
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Other', 'part': 'Bank statement'}, name='bank.pdf')
check('other document with its name', st == 200, r)
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Driving licence'})
check('document must be on the checklist', st == 400, r)
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Photograph'}, content=b'not an image', name='x.png', ctype='image/png')
check('fake image refused', st == 400, r)
st, r = upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Photograph'}, content=PDF, name='photo.pdf')
check('photo uploaded', st == 200, r)
check('supplier alerted about uploads', any(n.startswith('Visa document uploaded') for n in notes(desert)), notes(desert)[:4])
app = next(x for x in call('GET', f"/bookings/{b['id']}/visa", buyer)[1]['applications'] if x['id'] == a1)
check('nothing missing now for Ravi (both sides, photo, other)', app['missingDocs'] == [] and len(app['documents']) == 6 and any(d['part'] == 'Bank statement' for d in app['documents']), app)
doc = app['documents'][0]
st, f = call('GET', f"/visa/documents/{doc['id']}/file", desert)
check('supplier opens the document (private file)', st == 200 and f[0] == 'application/pdf', st)
check('outsider cannot open it', call('GET', f"/visa/documents/{doc['id']}/file", globe)[0] == 404, None)
st, r = call('POST', f"/visa/documents/{doc['id']}/review", buyer, {'accept': True, 'note': None})
check('buyer cannot review', st == 403, st)
st, r = call('POST', f"/visa/documents/{doc['id']}/review", desert, {'accept': False, 'note': None})
check('reject needs a reason', st == 400, r)
st, r = call('POST', f"/visa/documents/{doc['id']}/review", desert, {'accept': False, 'note': 'Back page is blurred'})
check('supplier rejects a blurred passport; buyer asked for a new copy', st == 200 and 'Visa document needs a new copy' in notes(buyer), notes(buyer)[:4])
app = next(x for x in call('GET', f"/bookings/{b['id']}/visa", buyer)[1]['applications'] if x['id'] == a1)
check('rejected side counts as missing again', 'Passport (front)' in app['missingDocs'], app['missingDocs'])
upload(buyer, f'/visa/applications/{a1}/documents', {'docName': 'Passport', 'part': 'Front'}, name='passport2.pdf')

# ---------- Status steps ----------
def status(t, aid, s, **kw): return call('POST', f'/visa/applications/{aid}/status', t, {'status': s, 'note': kw.get('note'), 'expectedBy': kw.get('expectedBy'), 'visaNumber': kw.get('visaNumber'), 'courierRef': kw.get('courierRef'), 'rejectionReason': kw.get('reason')})
st, r = status(buyer, a1, 'Submitted')
check('buyer cannot change the status', st == 403, st)
st, r = status(desert, a1, 'DocumentsReceived', note='All documents fine')
check('supplier: documents received', st == 200, r)
st, r = status(desert, a1, 'Submitted')
check('submitting needs the request accepted (confirmed)', st == 400 and 'Accept the visa request first' in r['message'], r)
t0 = call('GET', f"/bookings/{b['id']}/visa", buyer)[1]
check('tracker tells both sides the request is not accepted yet', t0.get('bookingStatus') == 'Pending', t0.get('bookingStatus'))
call('POST', f"/bookings/{b['id']}/confirm", desert, {'note': None, 'supplierReference': 'UAE-APP-1', 'ticketDetails': None, 'attachmentUrl': None})
check('submitted to the embassy', status(desert, a1, 'Submitted', expectedBy='2030-01-05')[0] == 200, None)
check('in process', status(desert, a1, 'InProcess')[0] == 200, None)
st, r = status(desert, a1, 'Delivered')
check('cannot deliver before approval', st == 400, r)
check('approved with visa number', status(desert, a1, 'Approved', visaNumber='UAE-784-2026-1')[0] == 200, None)
check('buyer told: approved', any(n == 'United Arab Emirates visa: Approved' for n in notes(buyer)), notes(buyer)[:4])
st, r = upload(desert, f'/visa/applications/{a1}/visa-file', {}, name='evisa.pdf')
check('supplier attaches the e-visa', st == 200, r)
check('delivered', status(desert, a1, 'Delivered', note='E-visa sent')[0] == 200, None)
st, f = call('GET', f'/visa/applications/{a1}/visa-file', buyer)
check('buyer downloads the visa', st == 200 and f[0] == 'application/pdf', st)
app = next(x for x in call('GET', f"/bookings/{b['id']}/visa", buyer)[1]['applications'] if x['id'] == a1)
check('timeline has every step', [e['status'] for e in app['timeline']] == ['DocumentsPending', 'DocumentsReceived', 'Submitted', 'InProcess', 'Approved', 'Delivered'] and app['visaNumber'] == 'UAE-784-2026-1' and app['hasVisaFile'], app['timeline'])
st, r = status(desert, a2, 'Rejected')
check('rejection needs the embassy reason', st == 400, r)
st, r = status(desert, a2, 'Rejected', reason='Insufficient funds shown')
check('Mala rejected with reason', st == 200, r)
st, r = status(desert, a2, 'InProcess')
check('closed application cannot move on', st == 400, r)
st, r = upload(buyer, f'/visa/applications/{a2}/documents', {'docName': 'Photograph'})
check('no uploads on a closed application', st == 400, r)

# ---------- Overdue, desk, admin ----------
st, b2 = book(buyer, ['Arun Das'], False)
t2 = call('GET', f"/bookings/{b2['id']}/visa", buyer)[1]
con = sqlite3.connect(DB); con.execute("UPDATE VisaApplications SET ExpectedBy = datetime('now', '-2 days') WHERE Id = ?", (t2['applications'][0]['id'],)); con.commit(); con.close()
call('POST', '/admin/escalation/run', admin)
check('overdue application: supplier and admin alerted, marked delayed', any(n.startswith('Visa overdue') for n in notes(desert)) and 'Visa application overdue' in notes(admin)
      and call('GET', f"/bookings/{b2['id']}/visa", buyer)[1]['applications'][0]['delayed'], notes(desert)[:4])
desk_b = call('GET', '/visa/desk', buyer)[1]; desk_s = call('GET', '/visa/desk', desert)[1]
check('visa desk: buyer sees 3 as applicant, supplier 3 to process', len([r for r in desk_b if not r['mine']]) == 3 and len([r for r in desk_s if r['mine']]) == 3, (len(desk_b), len(desk_s)))
check('admin sees all applications', len(call('GET', '/admin/visa/applications', admin)[1]) >= 3, None)

# ---------- Seller validation ----------
st, inv = call('GET', f"/inventory/{uae['id']}", desert)
keys = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
base = {k: inv[k] for k in keys}; base['selectedAgentIds'] = []
vi = inv['visa']
check('seller sees own fees and documents', vi['embassyFee'] == 300 and vi['serviceFee'] == 50 and vi['documents'][2]['name'] == 'Pan card', vi)

# ---------- Country page data (visa search) ----------
st, sr = call('POST', '/search', buyer, {'category': 'Visa', 'place': 'United Arab Emirates', 'date': __import__('datetime').date.today().isoformat(), 'nights': None, 'quantity': 1})
types = sorted({r['visa']['visaType'] for r in sr['results']}) if st == 200 else []
check('country page: tourist (30 / 60 days), business, transit, job seeker', types == ['Business', 'Job Seeker', 'Tourist', 'Transit'] and len(sr['results']) == 5, (types, len(sr.get('results', [])) if st == 200 else sr))
tr = next(r for r in sr['results'] if r['visa']['visaType'] == 'Transit')
check('documents per type with instructions (transit needs the flight ticket)', any(d['name'] == 'Flight ticket' and 'arrival and departure' in d['description'] for d in tr['visa']['documents']), tr['visa']['documents'])
check('important info and FAQs for the country page', any('Indian passport holders' in n for n in tr['visa']['notes']) and any('stay duration' in f['question'] for f in tr['visa']['faqs']), None)
check('no documents refused', call('PUT', f"/inventory/{uae['id']}", desert, {**base, 'visa': {**vi, 'documents': []}})[0] == 400, None)
check('express slower than standard refused', call('PUT', f"/inventory/{uae['id']}", desert, {**base, 'visa': {**vi, 'expressDays': 9}})[0] == 400, None)
st, r = call('PUT', f"/inventory/{uae['id']}", desert, {**base, 'visa': {**vi, 'serviceFee': 80}})
check('seller raises the service fee: listing price follows (380)', st == 200 and r['netPrice'] == 380, r.get('netPrice') if st == 200 else r)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
