"""CRM "Assigned to" from Staff logins + customer mobile compulsory (24 Nov 2026: "assigned staff drop down from staff creation"; "need phone
no for CRM and booking, auto fetch"). Run on a normally started API with fresh demo data (not run-suites.sh, which switches the booking
phone rule off): python tests/api/crmstaffcheck.py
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
def lead(t, **kw):
    b = {'title': None, 'contactName': 'Kavya', 'contactPhone': '9845012345', 'contactEmail': None, 'company': None, 'destination': 'Munnar', 'travelDate': None, 'pax': 2,
         'value': None, 'currency': 'INR', 'priority': 2, 'tags': [], 'assignedTo': None, 'assignedStaffId': None, 'source': 'Phone', 'notes': None, 'nextFollowUpAt': None}
    b.update(kw); return call('POST', '/crm/leads', t, b)

import time
for _ in range(60):  # test servers add the demo staff logins a few seconds after start
    if 'token' in (call('POST', '/auth/login', b={'identifier': 'karan@staff.m4t', 'password': 'Demo@1234'})[1] or {}): break
    time.sleep(5)
sky, karan, desert = login('skyline@demo.m4t'), login('karan@staff.m4t'), login('desert@demo.m4t')
asha = login('asha@staff.m4t')

# Who can be assigned
st, pp = call('GET', '/crm/people', sky)
staff = [p for p in pp['people'] if p['staffId']]
check('people: the owner first, then the active staff logins', st == 200 and pp['people'][0]['kind'] == 'Owner' and pp['people'][0]['staffId'] is None and len(staff) >= 1 and pp['myStaffId'] is None, pp)
kid = next(p['staffId'] for p in staff if p['name'].lower().startswith('karan'))
kname = next(p['name'] for p in staff if p['staffId'] == kid)
st, kp = call('GET', '/crm/people', karan)
check('a staff login sees itself as "me"', kp['myStaffId'] == kid, kp)

# Phone compulsory, with the country code
check('a lead without a mobile is refused', lead(sky, contactPhone=None)[0] == 400)
check('a lead with a wrong mobile is refused', lead(sky, contactPhone='call me')[0] == 400)
st, d = lead(sky, assignedStaffId=kid)
l1 = d['lead'] if st == 200 else {}
check('India: 9845012345 is saved as +91 98450 12345', st == 200 and l1['contactPhone'] == '+91 98450 12345', (st, d))
check('assigned to a staff login from the drop-down', l1.get('assignedStaffId') == kid and l1.get('assignedTo') == kname, l1)
st, d = lead(desert, contactPhone='050 123 4567', currency='AED')
check('UAE: 050 123 4567 is saved as +971 50 123 4567', st == 200 and d['lead']['contactPhone'] == '+971 50 123 4567', (st, d))
other = next(p['staffId'] for p in call('GET', '/crm/people', asha)[1]['people'] if p['staffId'])
check("another agency's staff login can't be chosen", lead(sky, assignedStaffId=other)[0] == 400)

# A typed name that matches a staff login is linked
st, d = lead(sky, contactPhone='+91 98450 22222', assignedTo=kname.upper())
check('a typed staff name is linked to the login', st == 200 and d['lead']['assignedStaffId'] == kid and d['lead']['assignedTo'] == kname, d['lead'] if st == 200 else d)
st, d = lead(sky, contactPhone='+91 98450 33333', assignedTo='Meena (part time)')
check('someone without a login can still be typed', st == 200 and d['lead']['assignedStaffId'] is None and d['lead']['assignedTo'] == 'Meena (part time)', d)

# My leads
st, mine = call('GET', '/crm/leads?mine=true', karan)
check("the staff member's \"My leads\" has only their leads", st == 200 and len(mine) >= 2 and all(x['assignedStaffId'] == kid for x in mine) and any(x['id'] == l1['id'] for x in mine), [(x['id'], x['assignedStaffId']) for x in mine][:6])
owner_name = pp['people'][0]['name']
st, d = call('PUT', f"/crm/leads/{l1['id']}", sky, {**{k: l1[k] for k in ['title', 'contactName', 'contactPhone', 'contactEmail', 'company', 'destination', 'travelDate', 'pax', 'value', 'currency', 'priority', 'tags', 'source', 'notes', 'nextFollowUpAt']},
                                                    'assignedTo': owner_name, 'assignedStaffId': None})
check('reassigned to the owner: logged', st == 200 and d['lead']['assignedStaffId'] is None and any(f'Assigned to {owner_name}' in a['text'] for a in d['activities']), (st, d if st != 200 else d['lead']))
check("the owner's \"My leads\" has it", any(x['id'] == l1['id'] for x in call('GET', '/crm/leads?mine=true', sky)[1]))
st, d = call('PUT', f"/crm/leads/{l1['id']}", sky, {**{k: l1[k] for k in ['title', 'contactName', 'contactEmail', 'company', 'destination', 'travelDate', 'pax', 'value', 'currency', 'priority', 'tags', 'source', 'notes', 'nextFollowUpAt']},
                                                    'contactPhone': '', 'assignedTo': None})
check('removing the mobile from a lead is refused', st == 400, (st, d))

# Bookings: the customer's mobile is compulsory
coastal = login('coastal@demo.m4t')
goa = next(i for i in call('GET', '/inventory', coastal)[1] if i['title'].startswith('Goa Beach Escape'))
bk = {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'Kavya', 'payDirect': True, 'travellers': [{'name': 'Kavya R', 'age': 30, 'gender': 'Female'}], 'rate': None}
st, r = call('POST', '/bookings', sky, {**bk, 'customerPhone': None})
check('a booking without the customer mobile is refused', st == 400 and 'mobile' in r['message'], (st, r))
st, r = call('POST', '/bookings', sky, {**bk, 'customerPhone': '98450 12345'})
check('a booking saves the mobile with +91', st == 200 and r['customerPhone'] == '+91 98450 12345', (st, r.get('customerPhone') if isinstance(r, dict) else r))
st, r = call('POST', '/flights/book', sky, {'legs': [], 'adults': 1, 'children': 0, 'infants': 0, 'travellers': [], 'customerName': 'X', 'customerPhone': None, 'notes': None, 'payOnCredit': False})
check('a flight booking without the customer mobile is refused', st == 400 and 'mobile' in r['message'], (st, r))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
