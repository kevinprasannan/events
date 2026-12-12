"""Customer look-up (owner, 23 Nov 2026): typing a phone / email / name finds the agency's own customers (saved list, past bookings, CRM, website
orders); a booking remembers its customer with the travellers (no passport details); other agencies never see them."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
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

globe = login('globe@demo.m4t'); other = login('buyer@demo.m4t'); coastal = login('coastal@demo.m4t')
inv = next(i for i in call('GET', '/inventory', coastal)[1] if i['status'] == 'Active' and not i['useRateCalendar'] and i['availableQuantity'] > 2 and i['category'] == 'Holidays')
st, bk = call('POST', '/bookings', globe, {'inventoryId': inv['id'], 'quantity': 2, 'travelDate': (inv.get('startDate') or '')[:10] or None, 'payDirect': True,
    'customerName': 'Ravi Menon', 'customerPhone': '+91 98450 11223', 'customerEmail': 'RAVI.Menon@Example.com',
    'travellers': [{'name': 'Ravi Menon', 'age': 34, 'gender': 'Male', 'documentNumber': 'P1234567'}, {'name': 'Meera Menon', 'age': 31, 'gender': 'Female', 'documentNumber': 'P7654321'}]})
check('a booking with the customer email', st in (200, 201) and bk.get('customerEmail') == 'ravi.menon@example.com', (st, bk if st >= 400 else bk.get('customerEmail')))

st, r = call('GET', '/customers/lookup?q=98450', globe)
m = r[0] if r else None
check('phone digits find the customer (remembered from the booking)', st == 200 and m and m['name'] == 'Ravi Menon' and m['phone'] == '9845011223' and m['email'] == 'ravi.menon@example.com' and m['customerId'], r)
check('with the travellers of the booking, never passport numbers', m and [t['name'] for t in m['travellers']] == ['Ravi Menon', 'Meera Menon'] and m['travellers'][0]['age'] == 34 and 'P1234567' not in json.dumps(r), m and m['travellers'])
check('one entry per person (saved list + booking merged)', len([x for x in r if x['phone'] == '9845011223']) == 1, r)
st, r = call('GET', '/customers/lookup?q=ravi.menon@exa', globe)
check('email finds the same customer', st == 200 and r and r[0]['phone'] == '9845011223', r)
st, r = call('GET', '/customers/lookup?q=Meera', globe)
st2, r2 = call('GET', '/customers/lookup?q=98450', other)
check("another agency never sees this agency's customers", st2 == 200 and not any(x['phone'] == '9845011223' for x in r2), r2)
check('fewer than 3 characters: no search', call('GET', '/customers/lookup?q=98', globe)[1] == [])

# CRM enquiry as a source
st, lead = call('POST', '/crm/leads', globe, {'title': 'Kerala trip', 'contactName': 'Anita Rao', 'contactPhone': '9123400099', 'contactEmail': 'anita@example.com', 'company': None, 'destination': 'Kochi',
    'travelDate': None, 'pax': 2, 'value': None, 'currency': None, 'priority': None, 'tags': [], 'assignedTo': None, 'source': None, 'notes': None, 'nextFollowUpAt': None})
st, r = call('GET', '/customers/lookup?q=91234', globe)
check('CRM enquiries are found too', st == 200 and any(x['name'] == 'Anita Rao' and x['source'] == 'CRM' for x in r), r)

# Saved list: add, duplicate, edit, delete
st, c = call('POST', '/customers', globe, {'name': 'Sanjay Iyer', 'phone': '0 99001 22334', 'email': 'sanjay@example.com', 'travellers': [{'name': 'Sanjay Iyer', 'age': 45, 'gender': 'Male'}], 'notes': 'Prefers aisle'})
check('add a customer by hand (phone tidied)', st == 200 and c['phone'] == '9900122334' and c['source'] == 'Manual', (st, c))
check('the same phone twice is refused', call('POST', '/customers', globe, {'name': 'X', 'phone': '9900122334', 'email': None, 'travellers': [], 'notes': None})[0] == 400)
st, c2 = call('PUT', f"/customers/{c['id']}", globe, {'name': 'Sanjay Iyer', 'phone': '9900122334', 'email': 'sanjay.iyer@example.com', 'travellers': [], 'notes': None})
check('edit a customer', st == 200 and c2['email'] == 'sanjay.iyer@example.com')
lst = call('GET', '/customers', globe)[1]
check('the list has the remembered and the added customers', {'Ravi Menon', 'Sanjay Iyer'} <= {x['name'] for x in lst} and next(x for x in lst if x['name'] == 'Ravi Menon')['bookings'] == 1, [(x['name'], x['bookings']) for x in lst])
check("another agency can't edit it", call('PUT', f"/customers/{c['id']}", other, {'name': 'Hack', 'phone': None, 'email': None, 'travellers': [], 'notes': None})[0] == 404)
check('delete a customer', call('DELETE', f"/customers/{c['id']}", globe)[0] == 204 and not any(x['id'] == c['id'] for x in call('GET', '/customers', globe)[1]))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
