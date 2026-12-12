"""User productivity at every level (owner, 22 Nov 2026) + agency staff logins.
Staff log in with their own email and work as the agency; the audit log names them; what each role may change;
the report per level (admin team, agencies, staff, sub-agents) with access by level; detail; email settings."""
import json, sys, datetime, urllib.request as u, urllib.error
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
def login(i, pw='Demo@1234'):
    st, r = call('POST', '/auth/login', b={'identifier': i, 'password': pw}); return r['token'] if st == 200 else None

admin = login('admin@marketplace4travel.com', 'Admin@1234')
coastal = login('coastal@demo.m4t'); buyer = login('buyer@demo.m4t')
uid = datetime.datetime.now().strftime('%H%M%S%f')[:10]

# ---- Staff logins ----
call('PUT', '/admin/staff/settings', admin, {'enabled': True, 'maxByPlan': {'Basic': 2, 'BasicPlus': 3, 'Premium': 5, 'PremiumPlus': 3, 'PremiumPlusApi': 25}})
def add(name, role, n):
    return call('POST', '/staff', coastal, {'name': name, 'email': f'{name.lower()}.{uid}@staff.test', 'phone': f'8{n}{uid[:8]}', 'role': role, 'active': True, 'note': None, 'password': 'Staff@1234'})
st, mia = add('Mia', 'Manager', 1); check('owner adds a Manager', st == 200 and mia['role'] == 'Manager', (st, mia))
st, sam = add('Sam', 'Staff', 2); check('owner adds a Staff login', st == 200, (st, sam))
st, rea = add('Rea', 'ReadOnly', 3); check('owner adds a Read-only login', st == 200, (st, rea))
st, e = add('Max', 'Staff', 4); check('plan limit: 4th active login refused (Premium Plus = 3)', st == 400 and 'allows 3' in e['message'], (st, e))
st, e = call('POST', '/staff', coastal, {'name': 'Dup', 'email': 'skyline@demo.m4t', 'phone': '', 'role': 'Staff', 'active': True, 'note': None, 'password': 'Staff@1234'})
check("an agency's email can't be a staff login", st == 400, (st, e))

st, r = call('POST', '/auth/login', b={'identifier': f'sam.{uid}@staff.test', 'password': 'wrong-pass'})
check('wrong staff password refused', st == 401)
samt = login(f'sam.{uid}@staff.test', 'Staff@1234'); reat = login(f'rea.{uid}@staff.test', 'Staff@1234'); miat = login(f'mia.{uid}@staff.test', 'Staff@1234')
check('staff log in with their own email', all([samt, reat, miat]))
st, me = call('GET', '/auth/me', samt)
check('staff work as the agency, named as themselves', st == 200 and me['agencyName'] == 'Coastal Holidays' and me['staff']['name'] == 'Sam' and me['staff']['role'] == 'Staff', me)
check('staff open the agency screens', call('GET', '/dashboard', samt)[0] == 200 and call('GET', '/inventory', samt)[0] == 200)

# ---- What each role may change ----
check("Staff can't change the account profile", call('PUT', '/account/profile', samt, {})[0] == 403)
check("Staff can't add staff", add.__call__ and call('POST', '/staff', samt, {'name': 'X', 'email': f'x.{uid}@staff.test', 'phone': '', 'role': 'Staff', 'active': True, 'note': None, 'password': 'Staff@1234'})[0] == 403)
check("Manager can't change the owner's password", call('PUT', '/account/password', miat, {'currentPassword': 'x', 'newPassword': 'y'})[0] == 403)
check("Read-only can't save anything", call('POST', '/todo/tasks', reat, {'title': 'x'})[0] == 403)
st, res = call('POST', '/flights/search', reat, {'legs': [{'from': 'Chennai (MAA)', 'to': 'Mumbai (BOM)', 'date': (datetime.date.today() + datetime.timedelta(days=20)).isoformat()}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy', 'tripType': 'OneWay'})
check('Read-only can still search', st != 403, (st, res if st >= 400 else 'ok'))
st, lst = call('GET', '/staff', samt)
check('Staff see only their own login on the staff page', st == 200 and [s['name'] for s in lst['staff']] == ['Sam'], lst)

# ---- Staff do real work: answer and confirm a booking request ----
st, cinv = call('GET', '/inventory', coastal)
ek = next(i for i in cinv if 'Coastal block' in i['title'])
st, bk = call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Asha'}], 'payDirect': True})
check('a buyer sends a booking request', st in (200, 201) and bk['status'] == 'Pending', (st, bk))
if st in (200, 201):
    st, a = call('POST', f"/bookings/{bk['id']}/acknowledge", samt)
    check('staff acknowledge the request', st == 200, (st, a))
    st, c = call('POST', f"/bookings/{bk['id']}/confirm", samt, {'note': None, 'supplierReference': 'PNR-SAM', 'ticketDetails': None, 'attachmentUrl': None})
    check('staff confirm it', st == 200 and c['status'] == 'Confirmed', (st, c))
st, act = call('GET', '/activity?category=Booking', coastal)
row = next((r for r in act['items'] if r['entityType'] == 'Booking' and str(r['entityId']) == str(bk.get('id')) and r['action'] == 'booking.updated'), None) if isinstance(bk, dict) else None
check("the agency's activity log names the staff member, not \"You\"", row and row['actorName'].startswith('Sam') and row['actorRole'] == 'Staff', row and (row['actorName'], row['actorRole']))

# ---- The report: agency owner ----
st, rep = call('GET', '/productivity?level=staff', coastal)
check('agency owner: levels = my agency / staff / sub-agents', st == 200 and [l['key'] for l in rep['levels']] == ['agencies', 'staff', 'subagents'], rep and rep.get('levels'))
srow = next((r for r in rep['rows'] if r['name'] == 'Sam'), None)
check('staff row: login, actions and work counted (request answered + ticket issued)', srow and srow['logins'] >= 1 and srow['actions'] >= 2 and srow['areas'].get('answer', 0) >= 1 and srow['areas'].get('ticket', 0) >= 1, srow)
check('staff row: answer time and tickets issued', srow and srow['answerMins'] is not None and srow['sales'] == 1, srow and (srow['answerMins'], srow['sales']))
check('only this agency\'s staff', {r['name'] for r in rep['rows']} == {'Mia', 'Sam', 'Rea'}, [r['name'] for r in rep['rows']])
st, ag = call('GET', '/productivity?level=agencies', coastal)
check('my agency: one row, with staff work, sales, answer time', st == 200 and len(ag['rows']) == 1 and ag['rows'][0]['work'] >= 2 and ag['rows'][0]['sales'] >= 1, ag['rows'])
st, x = call('GET', '/productivity?level=admins', coastal)
check("an agency can't open the admin team level", st == 200 and x['level'] != 'admins')
st, d = call('GET', f"/productivity/detail?level=staff&id={sam['id']}", coastal)
check('detail: days, work by kind, latest activity', st == 200 and len(d['days']) >= 28 and d['row']['work'] >= 2 and len(d['recent']) >= 2, (st, d and d.get('row')))

# ---- Staff themselves ----
st, mine = call('GET', '/productivity', samt)
check('a Staff login sees only their own work', st == 200 and [l['key'] for l in mine['levels']] == ['staff'] and [r['name'] for r in mine['rows']] == ['Sam'], mine and [r['name'] for r in mine['rows']])
st, mgr = call('GET', '/productivity?level=staff', miat)
check('a Manager sees every staff login of the agency', st == 200 and len(mgr['rows']) == 3)
st, x = call('GET', f"/productivity/detail?level=staff&id={mia['id']}", samt)
check("staff can't open someone else's detail", st in (403, 404), st)

# ---- Sub-agents ----
st, sl = call('POST', '/sites/wanderlust/auth/login', b={'email': 'subagent@demo.m4t', 'password': 'Demo@1234'})
st, sub = call('GET', '/productivity?level=subagents', buyer)
check('portal owner: sub-agent logins counted', st == 200 and any(r['logins'] >= 1 for r in sub['rows']), sub and sub['rows'][:3])

# ---- Admin ----
st, adm = call('GET', '/productivity?level=admins', admin)
check('Super admin: every level', st == 200 and [l['key'] for l in adm['levels']] == ['admins', 'agencies', 'staff', 'subagents'] and adm['canSettings'], adm and adm['levels'])
check('Super admin: the admin team with their logins', any(r['logins'] >= 1 for r in adm['rows']), [(r['name'], r['logins']) for r in adm['rows']])
st, aga = call('GET', '/productivity?level=agencies', admin)
check('Super admin: all agencies', st == 200 and len(aga['rows']) >= 10 and any(r['name'] == 'Coastal Holidays' and r['work'] >= 2 for r in aga['rows']))
st, ast = call('GET', '/productivity?level=staff', admin)
check('Super admin: staff of every agency, with their agency', st == 200 and any(r['name'] == 'Sam' and 'Coastal' in (r['sub'] or '') for r in ast['rows']))
st, fm = call('POST', '/admin/team', admin, {'firstName': 'Fin', 'lastName': 'Prod', 'email': f'fin.prod.{uid}@m4t.test', 'phone': f'7{uid[:9]}', 'password': 'Admin@1234x', 'role': 'Finance'})
fin = login(f'fin.prod.{uid}@m4t.test', 'Admin@1234x')
st, f = call('GET', '/productivity?level=agencies', fin)
check('another admin sees only their own work', st == 200 and [l['key'] for l in f['levels']] == ['admins'] and len(f['rows']) == 1 and not f['canSettings'], f and (f['levels'], len(f['rows'])))

# ---- Settings + email ----
st, s = call('PUT', '/admin/productivity/settings', admin, {'enabled': True, 'frequency': 'Daily', 'hour': 8, 'weekday': 1, 'admins': True, 'agencies': True, 'lastSentAt': None})
check('email settings saved', st == 200 and s['enabled'] and s['frequency'] == 'Daily' and s['agencies'])
st, r = call('POST', '/admin/productivity/send-now', admin)
check('"send me one now" queues the email', st == 200 and 'Sent' in r['message'], (st, r))
call('PUT', '/admin/productivity/settings', admin, {'enabled': False, 'frequency': 'Weekly', 'hour': 8, 'weekday': 1, 'admins': True, 'agencies': False, 'lastSentAt': None})

# ---- Switching a login off ends its session ----
st, _ = call('PUT', f"/staff/{rea['id']}", coastal, {'name': 'Rea', 'email': f'rea.{uid}@staff.test', 'phone': f'83{uid[:8]}', 'role': 'ReadOnly', 'active': False, 'note': None, 'password': None})
check('switched-off staff login: session ends at once', call('GET', '/auth/me', reat)[0] == 401)
st, r = call('POST', '/auth/login', b={'identifier': f'rea.{uid}@staff.test', 'password': 'Staff@1234'})
check('switched-off staff login: cannot log in', st == 403, (st, r))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
