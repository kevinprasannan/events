"""Booking corrections (23 Nov 2026; 24 Nov 2026: "booking correction need supplier or seller only"): the buyer sends a correction request to the
booking's supplier, who approves (value can be adjusted, applied and logged) or rejects with a reason; the supplier corrects its own booking
directly (not the travel date); MP4 admin only watches, with a rare edit (remark required). Prices are never a field. Also: US area codes.
Run on fresh demo data: python tests/api/correctioncheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def titles(t): n = call('GET', '/notifications', t)[1]; return [x.get('title', '') + ' ' + x.get('message', '') for x in (n.get('items', n) if isinstance(n, dict) else n)]

coastal, globe, other, admin = login('coastal@eventgaruda.com'), login('globe@eventgaruda.com'), login('buyer@eventgaruda.com'), login('admin@eventgaruda.com', 'Admin@1234')
goa = next(i for i in call('GET', '/inventory', coastal)[1] if i['title'].startswith('Goa Beach Escape'))
st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 2, 'customerName': 'Ravi Menon', 'customerPhone': '9845011223', 'payDirect': True,
    'travellers': [{'name': 'Ravi Menen', 'age': 34, 'gender': 'Male', 'documentNumber': 'P1234567'}, {'name': 'Meera Menon', 'age': 31, 'gender': 'Female'}], 'rate': None})
assert st == 200, (st, bk); bid = bk['id']; total = bk['totalAmount']

st, d = call('GET', f'/bookings/{bid}/corrections', globe)
fields = {f['field']: f for f in d['fields']}
check('correctable fields: contact, date, PNR, notes, each traveller (no prices)', {'customerName', 'travelDate', 'supplierReference', 'traveller:0:name', 'traveller:1:doc'} <= set(fields) and not any('price' in f or 'amount' in f.lower() for f in fields), list(fields)[:12])
check("another agency can't see the booking's corrections", call('GET', f'/bookings/{bid}/corrections', other)[0] == 404)

# Request only: nothing changes until admin decides
st, c = call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'traveller:0:name', 'value': 'Ravi Menon', 'reason': 'Spelling as on the passport'})
check('buyer sends a correction request', st == 200 and c['status'] == 'Pending' and c['currentValue'] == 'Ravi Menen' and c['newValue'] == 'Ravi Menon', (st, c))
check('nothing changes on the booking yet', call('GET', f'/bookings/{bid}', globe)[1]['travellers'][0]['name'] == 'Ravi Menen')
check('the same field twice is refused while waiting', call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'traveller:0:name', 'value': 'R Menon', 'reason': 'again'})[0] == 400)
check('a reason is required', call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'customerName', 'value': 'X Y', 'reason': ''})[0] == 400)
check('a bad date is refused', call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'travelDate', 'value': '31/12', 'reason': 'wrong date'})[0] == 400)
check('prices are not a field', call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'totalAmount', 'value': '1', 'reason': 'cheaper'})[0] == 400)
check('the supplier is told (not MP4)', any('Correction requested' in t and 'Ravi Menon' in t for t in titles(coastal)) and not any('Booking correction requested' in t for t in titles(admin)))
check("the supplier's to-do shows it", any(i['key'] == f"correction:{c['id']}" for i in call('GET', '/todo', coastal)[1]['items']))
check('MP4 admin only watches: deciding is refused', call('POST', f"/admin/corrections/{c['id']}/decide", admin, {'approve': True, 'value': None, 'note': None})[0] == 403)
check('the admin list shows it (view)', any(x['id'] == c['id'] for x in call('GET', '/admin/corrections', admin)[1]))
check('the buyer cannot decide its own request', call('POST', f"/booking-corrections/{c['id']}/decide", globe, {'approve': True, 'value': None, 'note': None})[0] == 403)
check('another agency cannot decide it', call('POST', f"/booking-corrections/{c['id']}/decide", other, {'approve': True, 'value': None, 'note': None})[0] == 404)

# The supplier approves with an adjusted value
st, a = call('POST', f"/booking-corrections/{c['id']}/decide", coastal, {'approve': True, 'value': 'Ravi K Menon', 'note': 'As on the passport scan'})
check('the supplier approves with an adjusted value', st == 200 and a['status'] == 'Approved' and a['appliedValue'] == 'Ravi K Menon', (st, a))
b2 = call('GET', f'/bookings/{bid}', globe)[1]
check('the booking now has the corrected name', b2['travellers'][0]['name'] == 'Ravi K Menon' and b2['totalAmount'] == total, b2['travellers'][0])
check('the requester is told', any('Correction approved' in t for t in titles(globe)))
check('decided twice is refused', call('POST', f"/booking-corrections/{c['id']}/decide", coastal, {'approve': False, 'value': None, 'note': 'x'})[0] == 400)

# The supplier corrects its own booking directly; the buyer is told
check('the supplier does not send requests (it corrects directly)', call('POST', f'/bookings/{bid}/corrections', coastal, {'field': 'supplierReference', 'value': 'GOA-9988', 'reason': 'New confirmation'})[0] == 400)
check('a reason is needed', call('PUT', f'/bookings/{bid}/data', coastal, {'changes': [{'field': 'supplierReference', 'value': 'GOA-9988'}], 'reason': ''})[0] == 400)
check('a new travel date is a booking change, not a correction', call('PUT', f'/bookings/{bid}/data', coastal, {'changes': [{'field': 'travelDate', 'value': '2027-01-10'}], 'reason': 'moved'})[0] == 400)
st, sd = call('PUT', f'/bookings/{bid}/data', coastal, {'changes': [{'field': 'supplierReference', 'value': 'GOA-9988'}], 'reason': 'New confirmation from the hotel'})
check('the supplier corrects the PNR / confirmation directly', st == 200 and call('GET', f'/bookings/{bid}', globe)[1].get('supplierReference') == 'GOA-9988', (st, sd))
check('...and the buyer is told', any('corrected' in t and 'GOA-9988' in t for t in titles(globe)))
check('the buyer cannot edit the booking directly', call('PUT', f'/bookings/{bid}/data', globe, {'changes': [{'field': 'notes', 'value': 'x'}], 'reason': 'mine'})[0] == 403)

# The supplier rejects a request (reason required)
st, c2 = call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'traveller:1:name', 'value': 'Meera K', 'reason': 'Short name'})
check('reject needs a note', call('POST', f"/booking-corrections/{c2['id']}/decide", coastal, {'approve': False, 'value': None, 'note': ''})[0] == 400)
st, r = call('POST', f"/booking-corrections/{c2['id']}/decide", coastal, {'approve': False, 'value': None, 'note': 'Must match the passport'})
check('the supplier rejects with a reason; nothing changed; the buyer is told', st == 200 and r['status'] == 'Rejected' and call('GET', f'/bookings/{bid}', globe)[1]['travellers'][1]['name'] == 'Meera Menon' and any('Must match the passport' in t for t in titles(globe)), (st, r))

# Withdraw
st, c3 = call('POST', f'/bookings/{bid}/corrections', globe, {'field': 'customerEmail', 'value': 'ravi@example.com', 'reason': 'Add the email'})
check('withdraw a waiting request', call('POST', f"/booking-corrections/{c3['id']}/withdraw", globe)[0] == 200 and call('POST', f"/booking-corrections/{c3['id']}/withdraw", globe)[0] == 400)

# Admin only views (owner, 24 Nov 2026: "booking correction need supplier means seller only, admin need only view")
st, ad = call('GET', f'/admin/booking-data/{bid}', admin)
check('admin can view the booking details (view only)', st == 200 and len(ad['fields']) >= 5 and ad['canEdit'] is False, (st, ad.get('canEdit')))
st, _ = call('PUT', f'/admin/booking-data/{bid}', admin, {'changes': [{'field': 'customerPhone', 'value': '+91 98450 99999'}], 'reason': 'Rare case: supplier unreachable'})
b3 = call('GET', f'/bookings/{bid}', globe)[1]
check('admin cannot edit the booking; nothing changed', st == 403 and b3['customerPhone'] != '+91 98450 99999', (st, b3.get('customerPhone')))
check('agents cannot use the admin edit', call('PUT', f'/admin/booking-data/{bid}', globe, {'changes': [], 'reason': 'x'})[0] == 403)
st, logs = call('GET', '/admin/audit?category=Booking&pageSize=200', admin)
check('changes are in the audit log', st == 200 and 'Ravi K Menon' in json.dumps(logs), (st, str(logs)[:300]))
check('admin lists all corrections', len(call('GET', '/admin/corrections?status=all', admin)[1]) >= 3)

# US area codes
def lead(phone):
    st, r = call('POST', '/crm/leads', globe, {'title': 'Area', 'contactName': 'X', 'contactPhone': phone, 'contactEmail': None, 'company': None, 'destination': None, 'travelDate': None, 'pax': None,
        'value': None, 'currency': 'USD', 'priority': 2, 'tags': [], 'assignedTo': None, 'source': 'Phone', 'notes': None, 'nextFollowUpAt': None}); return r['lead']['customerZone']
check('US area codes: 212 New York, 312 Chicago, 415 California, 602 Arizona, 808 Hawaii',
      [lead(p) for p in ['+1 212 555 0101', '+1 312 555 0101', '+1 415 555 0101', '+1 602 555 0101', '+1 808 555 0101']] == ['America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Phoenix', 'Pacific/Honolulu'])

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
