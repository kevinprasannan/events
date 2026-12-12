"""Visa workflow upgrade: every document view / download / upload / review and status change audited ("Document activity"),
two independent tracks (agency work vs official status), "additional information required" with a reply-by date and overdue alert,
document checks (passport expiry vs travel, name mismatch, missing back page), and comparing agencies for the same visa.
Run on fresh demo data: python tests/api/visa2check.py
"""
import json, os, sqlite3, sys, urllib.request as u, urllib.error, uuid
from datetime import date, datetime, timedelta, timezone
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
            return res.status, (json.loads(body) if body and 'json' in ct else (ct, body, res.headers.get('Content-Disposition')))
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def upload(t, path, fields, content=PDF, name='doc.pdf'):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: application/pdf\r\n\r\n'.encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', path, t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def notes(t): return [n['title'] for n in call('GET', '/notifications?take=60', t)[1]['items']]
def sql(q, *a):
    c = sqlite3.connect(DB); cur = c.execute(q, a); rows = cur.fetchall(); c.commit(); c.close(); return rows


buyer = login('buyer@demo.m4t'); desert = login('desert@demo.m4t'); globe = login('globe@demo.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')

# ---------- Compare agencies (same visa from two agencies) ----------
st, sr = call('POST', '/search', buyer, {'category': 'Visa', 'place': 'United Arab Emirates', 'date': date.today().isoformat(), 'nights': None, 'quantity': 1})
uae30 = next((r for r in sr['results'] if r['visa'] and r['visa']['visaType'] == 'Tourist' and r['visa']['entry'] == 'Single' and r['visa']['stayDays'] == 30), None) if st == 200 else None
check('the same UAE 30-day visa from several agencies is one result with an offer each', uae30 and len(uae30['offers']) >= 2 and {'Desert Rose Tourism', 'Coastal Holidays'} <= {o['sellerName'] for o in uae30['offers']}, uae30 and [o['sellerName'] for o in uae30['offers']])
if uae30:
    o = {x['sellerName']: x for x in uae30['offers']}
    dr, co = o.get('Desert Rose Tourism'), o.get('Coastal Holidays')
    check('each offer carries its own terms: processing days, express, documents', dr and co and dr['visa']['processingDays'] == 4 and co['visa']['processingDays'] == 3
          and dr['visa']['mandatoryDocs'] == 3 and co['visa']['mandatoryDocs'] == 2 and co['visa']['express'] and 'Photograph' in co['visa']['documents'], (dr and dr['visa'], co and co['visa']))
    check('each offer has the agency SLA / rating block for comparing', all('trust' in x for x in uae30['offers']), uae30['offers'][0].keys())

# ---------- A visa booking ----------
items = call('GET', '/marketplace?category=Visa&pageSize=60', buyer)[1]['items']
uae = next(i for i in items if i['title'].startswith('UAE Tourist e-Visa | 30'))
travel = (date.today() + timedelta(days=40)).isoformat()
st, b = call('POST', '/bookings', buyer, {'inventoryId': uae['id'], 'quantity': 2, 'travelDate': travel, 'customerName': 'Ravi', 'customerPhone': '9000000041', 'notes': None, 'payDirect': True,
                                          'travellers': [{'name': 'Ravi Kumar'}, {'name': 'Mala Kumar'}], 'rate': {'optionId': 'visa', 'guided': False, 'extras': [], 'visa': {'adults': 2, 'children': 0, 'express': False}}})
check('visa booked', st == 200, (st, b))
bid = b['id']
t = call('GET', f'/bookings/{bid}/visa', buyer)[1]
a1, a2 = t['applications'][0], t['applications'][1]
check('two tracks from the start: agency "Documents", official "Not submitted"', a1['stage'] == 'Documents' and a1['official'] == 'Not submitted', (a1['stage'], a1['official']))
check('checks ask for passport details first', any('passport details' in c['text'] for c in a1['checks']), a1['checks'])

def stage(tok, aid, s, note=None): return call('POST', f'/visa/applications/{aid}/stage', tok, {'stage': s, 'note': note})
def status(tok, aid, s, **kw): return call('POST', f'/visa/applications/{aid}/status', tok, {'status': s, 'note': kw.get('note'), 'expectedBy': None, 'visaNumber': kw.get('visa'), 'courierRef': None, 'rejectionReason': kw.get('reason'), 'infoDueAt': kw.get('due')})

check('agency steps need the request accepted first', stage(desert, a1['id'], 'Preparation')[0] == 400)
check('buyer cannot change the agency step', stage(buyer, a1['id'], 'Verification')[0] == 403)
call('POST', f'/bookings/{bid}/confirm', desert, {'note': None, 'supplierReference': 'UAE-9', 'ticketDetails': None, 'attachmentUrl': None})
st, r = stage(desert, a1['id'], 'ReadyToSubmit')
check('"Ready to submit" is refused while documents are missing', st == 400 and 'still missing' in r['message'], (st, r))
check('"With the embassy" can only come from the official status', stage(desert, a1['id'], 'WithAuthority')[0] == 400)
check('delivery / completed need the decision first', stage(desert, a2['id'], 'Collection')[0] == 400)

# ---------- Documents: upload, view, download, review: all audited ----------
for name, part in [('Photograph', None), ('Passport', 'Front'), ('Passport', 'Back'), ('Pan card', 'Front'), ('Pan card', 'Back')]:
    st, r = upload(buyer, f"/visa/applications/{a1['id']}/documents", {'docName': name, **({'part': part} if part else {})}, name=f"{name.lower().replace(' ', '-')}-{(part or 'x').lower()}.pdf")
    if st != 200: check(f'upload {name} {part}', False, r)
docs = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][0]['documents']
photo = next(d for d in docs if d['docName'] == 'Photograph')
st, f = call('GET', f"/visa/documents/{photo['id']}/file", desert)
check('supplier views a document (shown in the browser, not a download)', st == 200 and f[0] == 'application/pdf' and not f[2], (st, f and f[2]))
st, f = call('GET', f"/visa/documents/{photo['id']}/file?download=true", buyer)
check('buyer downloads a document (as a file)', st == 200 and f[2] and 'attachment' in f[2], (st, f and f[2]))
check('an outsider cannot open it', call('GET', f"/visa/documents/{photo['id']}/file", globe)[0] == 404)
for d in docs: call('POST', f"/visa/documents/{d['id']}/review", desert, {'accept': True, 'note': None})
a1 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][0]
check('reviewing documents moves the agency work to Verification', a1['stage'] == 'Verification' and a1['official'] == 'Not submitted', a1['stage'])
st, act = call('GET', f"/visa/applications/{a1['id']}/activity", buyer)
acts = [(x['action'], x['by']) for x in act] if st == 200 else []
check('document activity: uploads by the buyer, the view by the supplier, the download by the buyer, the acceptances',
      ('Uploaded', 'Wanderlust Travels') in acts and ('Viewed', 'Desert Rose Tourism') in acts and ('Downloaded', 'Wanderlust Travels') in acts and ('Accepted', 'Desert Rose Tourism') in acts, acts[:12])
check('agencies do not see IP addresses; MP4 admin does', all(x['ip'] is None for x in act) and any(x['ip'] for x in call('GET', f"/visa/applications/{a1['id']}/activity", admin)[1]), None)
check('outsiders cannot read the activity', call('GET', f"/visa/applications/{a1['id']}/activity", globe)[0] == 404)
check('the views and downloads are in the audit log too', sql("select count(*) from AuditLogs where Action in ('visa.doc.view','visa.doc.download') and EntityId = ?", str(a1['id']))[0][0] == 2)

# ---------- Agency work steps, apart from the official status ----------
for s in ['Preparation', 'QualityCheck', 'ReadyToSubmit']:
    st, r = stage(desert, a1['id'], s, 'Checked by Omar' if s == 'QualityCheck' else None)
    check(f'agency step {s}', st == 200, r)
a1 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][0]
check('agency work is "Ready to submit" while the official status is still "Not submitted"', a1['stage'] == 'ReadyToSubmit' and a1['official'] == 'Not submitted', (a1['stage'], a1['official']))
check('agency steps are on the timeline as agency steps', any(e['stage'] == 'QualityCheck' and e['note'] == 'Checked by Omar' for e in a1['timeline']), a1['timeline'][-3:])
chat = call('GET', f'/chat/Visa/{bid}', buyer)[1]['messages']
check('agency step posted in the visa chat, saying the official status is unchanged', any('agency step: Quality check' in m['body'] and 'official status still: Not submitted' in m['body'] for m in chat), chat[-2:])
st, r = status(desert, a1['id'], 'Submitted', note='ICP portal')
a1 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][0]
check('official "Submitted" moves the agency work to "With the embassy"', st == 200 and a1['official'] == 'Submitted' and a1['stage'] == 'WithAuthority', (a1['official'], a1['stage']))

# ---------- Additional information required ----------
check('asking for more information needs what is needed', status(desert, a1['id'], 'InfoRequested')[0] == 400)
check('the reply-by date cannot be in the past', status(desert, a1['id'], 'InfoRequested', note='Bank statement', due=(date.today() - timedelta(days=2)).isoformat())[0] == 400)  # 2 days: a date is past only once it is over everywhere (UTC-12)
due = (date.today() + timedelta(days=2)).isoformat()
st, r = status(desert, a1['id'], 'InfoRequested', note='Embassy wants the last 3 months bank statement', due=due)
a1 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][0]
check('information requested: official "Additional information requested", what and by when shown', st == 200 and a1['official'] == 'Additional information requested'
      and a1['infoRequest'] == 'Embassy wants the last 3 months bank statement' and a1['infoDueAt'][:10] == due and a1['stage'] == 'WithAuthority', (a1['official'], a1['infoRequest'], a1['infoDueAt']))
check('buyer alerted', 'United Arab Emirates visa: Additional information required' in notes(buyer))
st, tt = call('POST', f'/chat/Visa/{bid}', buyer, {'body': 'Visa status?', 'attachmentUrl': None})
check('the visa assistant gives both tracks and what is needed', 'official: Additional information requested' in tt['messages'][-1]['body'] and 'needed: Embassy wants' in tt['messages'][-1]['body'], tt['messages'][-1]['body'])
upload(buyer, f"/visa/applications/{a1['id']}/documents", {'docName': 'Other', 'part': 'Bank statement'})
check('buyer replies by uploading: the supplier hears it is the reply', any('in reply to your request' in n['message'] for n in call('GET', '/notifications?take=20', desert)[1]['items']), None)
sql('update VisaApplications set InfoDueAt = ? where Id = ?', (datetime.now(timezone.utc) - timedelta(days=1)).strftime('%Y-%m-%d 00:00:00'), a1['id'])
call('POST', '/admin/escalation/run', admin)
check('reply-by date passed: buyer and supplier alerted once', any(x.startswith('Visa: information overdue') for x in notes(buyer)) and any(x.startswith('No reply yet') for x in notes(desert)), None)
st, r = status(desert, a1['id'], 'Approved', visa='784-2026-1')
a1 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][0]
check('approved: official "Approved", agency work "Delivery", request cleared', a1['official'] == 'Approved' and a1['stage'] == 'Collection' and a1['infoRequest'] is None, (a1['official'], a1['stage']))
check('then the agency can complete it', stage(desert, a1['id'], 'Completed')[0] == 200)
st, act = call('GET', f"/visa/applications/{a1['id']}/activity", buyer)
kinds = {x['action'] for x in act}
check('activity has the agency steps, official statuses and the information request', {'Agency step', 'Official status', 'Information requested'} <= kinds, kinds)

# ---------- Document checks (suggestions) ----------
exp = (date.today() + timedelta(days=100)).isoformat()   # travel in 40 days: expires < 6 months after travel
st, r = call('POST', f"/visa/applications/{a2['id']}/passport", buyer, {'name': 'Malathi Krishnan', 'number': 'z1234567', 'expiry': exp, 'nationality': 'Indian', 'fromScan': True})
a2 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][1]
texts = [c['text'] for c in a2['checks']]
check('passport details saved (number upper-cased)', st == 200 and a2['passport']['number'] == 'Z1234567' and a2['passport']['expiry'][:10] == exp, a2['passport'])
check('warning: passport expires less than 6 months after travel', any('less than 6 months after travel' in x for x in texts), texts)
check('warning: name on the passport differs from the booking', any('differs from the booking' in x for x in texts), texts)
upload(buyer, f"/visa/applications/{a2['id']}/documents", {'docName': 'Passport', 'part': 'Front'})
a2 = call('GET', f'/bookings/{bid}/visa', desert)[1]['applications'][1]
check('warning: passport back page missing; supplier told a document waits for review', any('back page is missing' in c['text'] for c in a2['checks']) and any('waiting for your review' in c['text'] for c in a2['checks']), a2['checks'])
call('POST', f"/visa/applications/{a2['id']}/passport", buyer, {'name': 'Mala Kumar', 'number': 'Z1234567', 'expiry': (date.today() + timedelta(days=2000)).isoformat(), 'nationality': 'Indian'})
a2 = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications'][1]
check('correct details: no expiry or name warning', not any('6 months' in c['text'] or 'differs' in c['text'] or 'expired' in c['text'] for c in a2['checks']), a2['checks'])
act2 = call('GET', f"/visa/applications/{a2['id']}/activity", buyer)[1]
check('passport number masked in the activity', any(x['action'] == 'Passport details' and '•••••567' in x['title'] and 'Z1234567' not in x['title'] for x in act2), [x['title'] for x in act2 if x['action'] == 'Passport details'])
check('outsiders cannot save passport details', call('POST', f"/visa/applications/{a2['id']}/passport", globe, {'name': 'X', 'number': None, 'expiry': None, 'nationality': None})[0] == 404)

# ---------- Travellers' documents on other bookings are audited too ----------
trip = next(x for x in call('GET', '/bookings?scope=trips', buyer)[1] if x['category'] != 'Visa' and x['status'] in ('Confirmed', 'Pending'))
st, r = upload(buyer, f"/bookings/{trip['id']}/traveller-docs", {'travellerIndex': '0', 'docType': 'Passport', 'part': 'Front'})
td = call('GET', f"/bookings/{trip['id']}/traveller-docs", buyer)[1]['travellers'][0]['documents'][-1]
call('GET', f"/traveller-docs/{td['id']}/file", buyer); call('GET', f"/traveller-docs/{td['id']}/file?download=true", buyer)
rows = sql("select Action from AuditLogs where Action like 'traveller-doc.%' and EntityType = 'Booking'")
check("travellers' documents: upload, view and download are audited", {'traveller-doc.upload', 'traveller-doc.view', 'traveller-doc.download'} <= {x[0] for x in rows}, rows)

# ---------- Who received the request ----------
tb = call('GET', f'/bookings/{bid}/visa', buyer)[1]; ts = call('GET', f'/bookings/{bid}/visa', desert)[1]; ta = call('GET', f'/bookings/{bid}/visa', admin)[1]
check('buyer sees which agency received it', tb['supplier'] == 'Desert Rose Tourism' and tb['requestedBy'] is None, (tb['supplier'], tb['requestedBy']))
check('supplier sees who asked', ts['requestedBy'] == 'Wanderlust Travels' and ts['supplier'] is None, (ts['supplier'], ts['requestedBy']))
check('MP4 admin sees both', ta['supplier'] == 'Desert Rose Tourism' and ta['requestedBy'] == 'Wanderlust Travels', (ta['supplier'], ta['requestedBy']))
rows = [r for r in call('GET', '/admin/visa/applications', admin)[1] if r['bookingId'] == bid]
check("admin's visa list has buyer and supplier", rows and rows[0]['buyer'] == 'Wanderlust Travels' and rows[0]['seller'] == 'Desert Rose Tourism', rows[:1])

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
