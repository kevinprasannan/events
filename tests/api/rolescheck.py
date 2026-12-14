"""Roles & screen access (owner, 28 Nov 2026: "User screen access on off or Read only ... if want to stop for some role and create some role").
Custom roles for the MP4 admin team and for agency staff logins: Off / View / Full per screen area, built-in roles unchanged.
Run on a normally started API with sample data (staff logins of Test Agency - Network API): python tests/api/rolescheck.py
"""
import json, sys, uuid, urllib.request as u, urllib.error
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
    st, r = call('POST', '/auth/login', b={'identifier': i, 'password': pw})
    return r['token'] if st == 200 and r and r.get('token') else None

RUN = uuid.uuid4().hex[:6]
admin = login('admin@eventgaruda.com', 'Admin@1234')

# ---------------- MP4 admin team ----------------
st, book = call('GET', '/admin/roles', admin)
check('admin: roles book with areas and the 4 built-in roles', st == 200 and len(book['areas']) >= 20 and sum(1 for r in book['roles'] if r['builtIn']) == 4 and book['canEdit'], (st, book and len(book.get('areas', []))))
fin = next(r for r in book['roles'] if r['id'] == 'builtin:Finance')
check('built-in Finance shown as it really works: fees Full, agents View', fin['levels']['fees'] == 'Full' and fin['levels']['agents'] == 'View', fin['levels'])

email = f'desk.{RUN}@example.com'
st, m = call('POST', '/admin/team', admin, {'firstName': 'Desk', 'lastName': RUN, 'email': email, 'phone': '98' + str(uuid.uuid4().int)[:8], 'password': 'Desk@2026xy', 'role': 'Support'})
check('admin: team member added (Support)', st == 200, (st, m))
levels = {a['key']: 'Off' for a in book['areas']}
levels.update({'bookings': 'Full', 'payments': 'View', 'fees': 'Full', 'system': 'Full'})
st, role = call('PUT', '/admin/roles', admin, {'name': f'Bookings desk {RUN}', 'base': 'Support', 'levels': levels, 'note': 'test'})
check('admin: custom role saved; a locked area never Full', st == 200 and role['levels']['system'] == 'View' and role['levels']['agents'] == 'Off', (st, role))
st, _ = call('PUT', '/admin/roles', admin, {'name': f'Bookings desk {RUN}', 'base': 'Support', 'levels': levels})
check('admin: duplicate role name refused', st == 400)
st, _ = call('POST', '/admin/roles/assign', admin, {'personId': m['id'], 'roleId': role['id']})
check('admin: role given', st == 200)
st, team = call('GET', '/admin/team', admin)
check('Admin Team shows the custom role', any(x['id'] == m['id'] and x.get('customRole') == role['name'] for x in team))
desk = login(email, 'Desk@2026xy')
st, me = call('GET', '/access/me', desk)
check('/access/me: custom role with levels', st == 200 and me['custom'] and me['levels']['agents'] == 'Off' and me['levels']['bookings'] == 'Full', me)
check('Off: Agents list refused', call('GET', '/admin/users', desk)[0] == 403)
check('Full: bookings open', call('GET', '/admin/bookings', desk)[0] == 200)
check('View: payments settings readable', call('GET', '/admin/payments/collection', desk)[0] == 200)
st, r = call('PUT', '/admin/payments/collection', desk, {})
check('View: payments change refused with the reason', st == 403 and 'only view' in (r or {}).get('message', ''), (st, r))
st, r = call('POST', '/admin/platform-fees/run', desk)
check('Full overrides the base role: Support may now run platform fees', st != 403, (st, r))
check('locked area: can look at roles, cannot change them', call('GET', '/admin/roles', desk)[0] == 200 and call('PUT', '/admin/roles', desk, {'name': 'x' + RUN, 'base': 'Support', 'levels': {}})[0] == 403)
check('always open: dashboard stats + bell', call('GET', '/notifications', desk)[0] == 200)
check("can't give yourself a role", call('POST', '/admin/roles/assign', admin, {'personId': next(x['id'] for x in team if x['isYou']), 'roleId': role['id']})[0] == 400)
# Changing the built-in role on Admin Team removes the custom role.
call('PUT', f"/admin/team/{m['id']}", admin, {'role': 'Finance', 'status': 'Active'})
desk = login(email, 'Desk@2026xy')  # a role change on Admin Team signs them out
check('a new built-in role on Admin Team replaces the custom role', call('GET', '/access/me', desk)[1]['custom'] is False)
check('back on built-in Finance: Agents list readable again', call('GET', '/admin/users', desk)[0] == 200)
st, _ = call('DELETE', f"/admin/roles/{role['id']}", admin)
check('admin: role deleted', st == 200)
call('PUT', f"/admin/team/{m['id']}", admin, {'role': 'ReadOnly', 'status': 'Suspended'})

# ---------------- Agency staff logins ----------------
owner = login('networkapi@eventgaruda.com')
ravi, asha, neha = login('ravi@eventgaruda.com'), login('asha@eventgaruda.com'), login('neha@eventgaruda.com')
if not (owner and ravi and asha):
    check('sample staff logins present', False, 'needs sample data (Test Agency - Network API staff)')
else:
    st, ab = call('GET', '/access/agency', owner)
    check('agency: roles book (owner can edit)', st == 200 and ab['canEdit'] and len(ab['people']) >= 3, (st, ab and ab.get('canEdit')))
    check('agency: a Manager can look but not edit', call('GET', '/access/agency', asha)[1]['canEdit'] is False and call('PUT', '/access/agency', asha, {'name': 'x', 'base': 'Staff', 'levels': {}})[0] == 403)
    check('agency: a Staff login cannot see roles', call('GET', '/access/agency', ravi)[0] == 403)
    lv = {a['key']: 'Full' for a in ab['areas']}
    lv.update({'crm': 'Off', 'inventory': 'View', 'owner': 'Full'})
    st, tr = call('PUT', '/access/agency', owner, {'name': f'Ticketing {RUN}', 'base': 'Staff', 'levels': lv})
    check('agency: role saved (owner area kept at View)', st == 200 and tr['levels']['owner'] == 'View', (st, tr))
    rid = next(p['id'] for p in ab['people'] if p['email'] == 'ravi@eventgaruda.com')
    check('agency: role given to Ravi', call('POST', '/access/agency/assign', owner, {'personId': rid, 'roleId': tr['id']})[0] == 200)
    ravi = login('ravi@eventgaruda.com')
    check('Ravi: CRM Off', call('GET', '/crm/leads', ravi)[0] == 403)
    check('Ravi: My Inventory View (list opens)', call('GET', '/inventory', ravi)[0] == 200)
    st, r = call('POST', '/inventory', ravi, {})
    check('Ravi: My Inventory change refused', st == 403 and 'only view' in (r or {}).get('message', ''), (st, r))
    check('Ravi: Sales Full (bookings open)', call('GET', '/bookings', ravi)[0] == 200)
    check('Ravi: owner-only stays owner-only', call('POST', '/subscriptions/quote', ravi, {})[0] in (403, 400, 404))
    check('Neha (built-in Read-only) unchanged', call('GET', '/access/me', neha)[1]['custom'] is False and call('GET', '/crm/leads', neha)[0] == 200)
    check('agency: remove role', call('POST', '/access/agency/assign', owner, {'personId': rid, 'roleId': None})[0] == 200)
    check('Ravi back to Staff: CRM open again', call('GET', '/crm/leads', ravi)[0] == 200)
    check('agency: role deleted', call('DELETE', f"/access/agency/{tr['id']}", owner)[0] == 200)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
