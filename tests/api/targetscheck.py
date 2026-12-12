"""Sales targets (owner, 26 Nov 2026: "Target need to set monthly, product and account manager; when target reached ... arrow hits the fish; if
target in control like monthly divided daily, till-date average is well means 'in control', less means push the workforce").
MP4 admin sets targets per product and per account manager, agencies their own (product, staff login, overall); who may set what; pace maths
for a known day (Super admin ?at=); a confirmed booking moves the actuals; reaching a target stamps it and alerts once; behind-pace alert once
a day; weekly summary; copy last month. Run on a normally started API with sample data. Usage: python tests/api/targetscheck.py
(BASE=http://localhost:5097 for another copy)."""
import json, os, sys, time, calendar, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('BASE', 'http://localhost:5082') + '/api'
fails = []
def call(m, p, t=None, b=None, h=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **(h or {})})
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:200]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    for _ in range(12):   # the login rate limit may still be full from an earlier suite
        st, r = call('POST', '/auth/login', b={'identifier': i, 'password': pw})
        if st != 429: return r['token']
        time.sleep(10)
    raise SystemExit('login rate-limited')
CAT = {'Airline': 1, 'Hotel': 2, 'Holidays': 3, 'Bus': 4, 'Car': 5, 'Visa': 6, 'Activity': 7, 'Sightseeing': 8, 'Helicopter': 9, 'Cruise': 10, 'Event': 11}

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t')
asha = login('asha@staff.m4t'); ravi = login('ravi@staff.m4t'); neha = login('neha@staff.m4t')
ist = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=5, minutes=30)
month = ist.strftime('%Y-%m')
nxt = (ist.replace(day=1) + dt.timedelta(days=32)).replace(day=1)
next_month = nxt.strftime('%Y-%m')

# ---- an account manager (a Finance admin) for the buying agency ----
st, team = call('GET', '/admin/team', admin)
fin = next((x for x in team if x['email'] == 'fiona.targets@m4t.example'), None) if st == 200 else None
if not fin:
    st, fin = call('POST', '/admin/team', admin, {'firstName': 'Fiona', 'lastName': 'Targets', 'email': 'fiona.targets@m4t.example', 'phone': '9888800071', 'password': 'Finance@123', 'role': 'Finance'})
    check('a Finance admin to manage agencies', st == 200, (st, fin))
st, sup = call('POST', '/admin/team', admin, {'firstName': 'Sunil', 'lastName': 'Support', 'email': 'sunil.targets@m4t.example', 'phone': '9888800072', 'password': 'Support@123', 'role': 'Support'})
finance = login('fiona.targets@m4t.example', 'Finance@123'); support = login('sunil.targets@m4t.example', 'Support@123')
buyer_id = call('GET', '/auth/me', buyer)[1]['id']; seller_id = call('GET', '/auth/me', seller)[1]['id']
check('the buying agency gets Fiona as account manager', call('PUT', f'/admin/users/{buyer_id}/manager', admin, {'managerId': fin['id']})[0] == 200)

# ---- the listing to sell ----
listing = next(i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['bookingMode'] == 'Online' and i['category'] in ('Activity', 'Sightseeing') and not i.get('useRateCalendar'))
cat = CAT[listing['category']]

# ---- admin: product + manager + overall targets (value and count) ----
r0 = call('GET', f'/admin/targets?month={month}', admin)[1]
before_prod = next((t for t in r0['targets'] if t['kind'] == 'product' and t['refId'] == cat and t['currency'] == 'INR'), None)
base_val = before_prod['value']['actual'] if before_prod and before_prod.get('value') else None
items = [
    {'kind': 'product', 'refId': cat, 'currency': 'INR', 'valueTarget': 900000000, 'countTarget': 100000, 'note': 'Big push'},
    {'kind': 'manager', 'refId': fin['id'], 'currency': 'INR', 'valueTarget': 900000000, 'countTarget': 1},
    {'kind': 'total', 'refId': 0, 'currency': 'INR', 'valueTarget': 1000000000},
]
st, res = call('PUT', '/admin/targets', admin, {'month': month, 'items': items, 'replace': False})
check('Super admin sets product, manager and overall targets', st == 200 and res['saved'] == 3, (st, res))
check("Support admins can't set targets", call('PUT', '/admin/targets', support, {'month': month, 'items': items})[0] == 403)
check('Support admins can read them', call('GET', '/admin/targets', support)[0] == 200)
check('Finance admins may set targets', call('PUT', '/admin/targets', finance, {'month': month, 'items': [items[2]], 'replace': False})[0] == 200)
check("agencies can't set MP4 targets", call('PUT', '/admin/targets', seller, {'month': month, 'items': items})[0] == 403)
check("agencies can't read MP4 targets", call('GET', '/admin/targets', seller)[0] == 403)
check('a bad kind is refused', call('PUT', '/admin/targets', admin, {'month': month, 'items': [{'kind': 'staff', 'refId': 1, 'currency': 'INR', 'valueTarget': 5}], 'replace': False})[0] == 400)
check('a manager must be an admin', call('PUT', '/admin/targets', admin, {'month': month, 'items': [{'kind': 'manager', 'refId': seller_id, 'currency': 'INR', 'valueTarget': 5}], 'replace': False})[0] == 400)
check('a far month is refused', call('PUT', '/admin/targets', admin, {'month': '2030-01', 'items': [items[2]]})[0] == 400)

r1 = call('GET', f'/admin/targets?month={month}', admin)[1]
prod = next(t for t in r1['targets'] if t['kind'] == 'product' and t['refId'] == cat)
mgr = next(t for t in r1['targets'] if t['kind'] == 'manager' and t['refId'] == fin['id'])
check('the report: India time, value + count paces, rules explained', r1['zone'] == 'Asia/Kolkata' and prod['value'] and prod['count'] and 'manager' in r1['rules'] and r1['canEdit'], r1.get('rules'))
mine = call('GET', '/admin/targets?mine=true', finance)[1]
check("the manager sees only their own target with mine=true", [t['id'] for t in mine['targets']] == [mgr['id']] and mine['targets'][0]['mine'], [t['name'] for t in mine['targets']])

# ---- pace maths on a known day: next month, day 10 at noon India time ----
dim = calendar.monthrange(nxt.year, nxt.month)[1]
call('PUT', '/admin/targets', admin, {'month': next_month, 'items': [{'kind': 'total', 'refId': 0, 'currency': 'INR', 'valueTarget': 300000, 'countTarget': 30}], 'replace': True})
at = f'{next_month}-10T06:30:00Z'
st, rp = call('GET', f'/admin/targets?month={next_month}&at={at}', admin)
t = rp['targets'][0] if st == 200 and rp['targets'] else None
check('pace: day 10 of the month', st == 200 and rp['day'] == 10 and rp['daysInMonth'] == dim and rp['phase'] == 'current', (st, rp if st != 200 else (rp['day'], rp['phase'])))
if t:
    v, c = t['value'], t['count']
    check('pace: expected so far = target × 10 / days in month', abs(v['expectedNow'] - round(300000 * 10 / dim, 2)) < 0.01 and abs(c['expectedNow'] - round(30 * 10 / dim, 2)) < 0.01, (v['expectedNow'], c['expectedNow']))
    check('pace: nothing sold = Push needed (red), need per day over the days left', v['status'] == 'push' and v['tone'] == 'red' and v['daysLeft'] == dim - 9 and abs(v['needPerDay'] - round(300000 / (dim - 9), 2)) < 0.01, (v['status'], v['tone'], v['daysLeft'], v['needPerDay']))
st, rpa = call('GET', f'/admin/targets?month={next_month}&at={next_month}-01T00:00:00Z', finance)
check("only a Super admin may move the clock (at is ignored for others)", st == 200 and rpa['phase'] == 'upcoming', rpa.get('phase'))
check('a coming month: Upcoming', rpa['targets'][0]['value']['status'] == 'upcoming')

# ---- copy last month ----
st, cp = call('POST', f'/admin/targets/copy?from={month}&to={next_month}', admin)
check('copy this month into next month (keeps the one already set)', st == 200 and cp['copied'] == 2, (st, cp))
rn = call('GET', f'/admin/targets?month={next_month}', admin)[1]
check('next month now has product, manager and overall', {x['kind'] for x in rn['targets']} == {'product', 'manager', 'total'} and next(x for x in rn['targets'] if x['kind'] == 'total')['value']['target'] == 300000)
check('copy with nothing to copy is refused', call('POST', f'/admin/targets/copy?from=2020-01&to={next_month}', admin)[0] == 400)

# ---- agency targets: product, staff, overall ----
staff = call('GET', '/staff', seller)[1]['staff']
asha_id = next(s['id'] for s in staff if s['email'] == 'asha@staff.m4t'); ravi_id = next(s['id'] for s in staff if s['email'] == 'ravi@staff.m4t')
ag_items = [
    {'kind': 'total', 'refId': 0, 'currency': 'INR', 'valueTarget': 900000000},
    {'kind': 'product', 'refId': cat, 'currency': 'INR', 'countTarget': 1},
    {'kind': 'staff', 'refId': asha_id, 'currency': 'INR', 'countTarget': 1},
    {'kind': 'staff', 'refId': ravi_id, 'currency': 'INR', 'countTarget': 50},
]
st, res = call('PUT', '/targets', seller, {'month': month, 'items': ag_items, 'replace': True})
check('agency owner sets overall, product and staff targets', st == 200 and res['saved'] == 4, (st, res))
check('a Manager staff login may set targets', call('PUT', '/targets', asha, {'month': month, 'items': ag_items, 'replace': True})[0] == 200)
check("a Staff login can't set targets", call('PUT', '/targets', ravi, {'month': month, 'items': ag_items})[0] == 403)
check("a Read-only login can't set targets", call('PUT', '/targets', neha, {'month': month, 'items': ag_items})[0] == 403)
check("an agency can't use a manager target", call('PUT', '/targets', seller, {'month': month, 'items': [{'kind': 'manager', 'refId': fin['id'], 'currency': 'INR', 'valueTarget': 5}], 'replace': False})[0] == 400)
check("another agency's staff login is refused", call('PUT', '/targets', buyer, {'month': month, 'items': [{'kind': 'staff', 'refId': asha_id, 'currency': 'INR', 'countTarget': 5}], 'replace': False})[0] == 400)
check("admin can't use the agency targets", call('GET', '/targets', admin)[0] == 403)
rv = call('GET', '/targets', ravi)[1]
check('a Staff login sees the agency targets and only its own staff target', not rv['canEdit'] and [x['refId'] for x in rv['targets'] if x['kind'] == 'staff'] == [ravi_id] and any(x['kind'] == 'total' for x in rv['targets']), [(x['kind'], x['refId']) for x in rv['targets']])
check('its own target is marked "mine"', next(x for x in rv['targets'] if x['kind'] == 'staff')['mine'])
ro = call('GET', '/targets', seller)[1]
check('the owner sees every target and the staff list', ro['canEdit'] and len(ro['targets']) == 4 and ro['peopleLabel'] == 'Staff login' and len(ro['people']) >= 3)
a_prod0 = next(x for x in ro['targets'] if x['kind'] == 'product')['count']['actual']
a_asha0 = next(x for x in ro['targets'] if x['kind'] == 'staff' and x['refId'] == asha_id)['count']['actual']
# targets just above what is already sold (the suite may run again on the same database): this test's bookings reach them
ag_items[1]['countTarget'] = int(a_prod0) + 2; ag_items[2]['countTarget'] = int(a_asha0) + 1
check('targets updated', call('PUT', '/targets', seller, {'month': month, 'items': ag_items, 'replace': True})[0] == 200)

# ---- a confirmed booking moves the actuals ----
# the manager's bookings target = what Fiona's agency has so far + 1, so this booking reaches it
call('PUT', '/admin/targets', admin, {'month': month, 'items': [{'kind': 'manager', 'refId': fin['id'], 'currency': 'INR', 'valueTarget': 900000000, 'countTarget': int(mgr['count']['actual']) + 1}], 'replace': False})
call('POST', '/admin/targets/run', admin)   # stamps anything already reached by sample data, so the next run shows only this booking
day = max(listing['startDate'][:10], (dt.date.today() + dt.timedelta(days=5)).isoformat())
def book(tok, extra=None):
    it = call('GET', f"/marketplace/{listing['id']}", tok, h=extra)[1] or {}
    rate = None
    if (it.get('package') or {}).get('slots'):
        pk = it['package']; rate = {'optionId': '', 'tour': {'slotId': pk['slots'][0]['id'], 'tickets': {t['id']: 1 for t in (pk.get('tickets') or [])[:1]} or None}}
    return call('POST', '/bookings', tok, {'inventoryId': listing['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False, 'rate': rate}, h=extra)
st, bk = book(buyer)
check('a confirmed marketplace booking (buyer managed by Fiona)', st == 200 and bk['status'] == 'Confirmed', (st, bk))
amt = bk['totalAmount'] if st == 200 else 0
st, bk2 = book(asha, {'X-M4T-Own': '1'})
check("Asha (staff) books the agency's own stock in-house", st == 200 and bk2['status'] == 'Confirmed', (st, bk2))

r2 = call('GET', f'/admin/targets?month={month}', admin)[1]
prod2 = next(t for t in r2['targets'] if t['kind'] == 'product' and t['refId'] == cat)
mgr2 = next(t for t in r2['targets'] if t['kind'] == 'manager' and t['refId'] == fin['id'])
check("admin product target: the sale counts (value and count)", prod2['value']['actual'] >= prod['value']['actual'] + amt - 0.01 and prod2['count']['actual'] >= prod['count']['actual'] + 1, (prod['value']['actual'], prod2['value']['actual'], amt))
check("manager target: the managed buyer's purchase counts", mgr2['count']['actual'] >= mgr['count']['actual'] + 1 and mgr2['value']['actual'] >= mgr['value']['actual'] + amt - 0.01, (mgr['count'], mgr2['count']))
ro2 = call('GET', '/targets', seller)[1]
check("agency product target: both sales count", next(x for x in ro2['targets'] if x['kind'] == 'product')['count']['actual'] == a_prod0 + 2, (a_prod0, next(x for x in ro2['targets'] if x['kind'] == 'product')['count']))
asha2 = next(x for x in ro2['targets'] if x['kind'] == 'staff' and x['refId'] == asha_id)
ravi2 = next(x for x in ro2['targets'] if x['kind'] == 'staff' and x['refId'] == ravi_id)
check("staff target: Asha's booking counts for Asha, not Ravi", asha2['count']['actual'] == a_asha0 + 1 and asha2['count']['status'] == 'achieved' and ravi2['count']['actual'] == 0, (asha2['count'], ravi2['count']))

# ---- achieved: stamped and told once ----
def notes(tok, typ):
    r = call('GET', '/notifications?take=100', tok)[1]
    items = r if isinstance(r, list) else (r.get('items') or r.get('notifications') or [])
    return [n for n in items if n.get('type') == typ]
n_ach0 = len(notes(seller, 'target.achieved')); n_mgr0 = len(notes(finance, 'target.achieved'))
st, run1 = call('POST', '/admin/targets/run', admin)
check('the run stamps the reached targets (agency product, Asha, manager bookings)', st == 200 and run1['achieved'] >= 3, (st, run1))
n_ach1 = len(notes(seller, 'target.achieved')); n_mgr1 = len(notes(finance, 'target.achieved'))
check('the agency is told: product + Asha targets achieved', n_ach1 >= n_ach0 + 2, (n_ach0, n_ach1))
check('the account manager is told: bookings target achieved', n_mgr1 == n_mgr0 + 1, (n_mgr0, n_mgr1))
ro3 = call('GET', '/targets', seller)[1]
check('achieved targets carry the stamp', next(x for x in ro3['targets'] if x['kind'] == 'product')['count']['achievedAt'] and asha2 and next(x for x in ro3['targets'] if x['kind'] == 'staff' and x['refId'] == asha_id)['count']['achievedAt'])
st, run2 = call('POST', '/admin/targets/run', admin)
check('a second run tells nobody again', st == 200 and len(notes(seller, 'target.achieved')) == n_ach1 and len(notes(finance, 'target.achieved')) == n_mgr1, run2)

# ---- behind pace: once a day, from 11:00 local (on day 10 of next month, so today's real alerts don't get in the way) ----
check("the agency copies its targets into next month", call('POST', f'/targets/copy?from={month}&to={next_month}', seller)[1]['copied'] == 4)
nb0 = len(notes(seller, 'target.behind')); nm0 = len(notes(finance, 'target.behind'))
call('POST', f'/admin/targets/run?at={next_month}-10T03:00:00Z', admin)   # 08:30 India time
check('before 11:00 local: no behind-pace alert', len(notes(seller, 'target.behind')) == nb0)
late = f'{next_month}-10T08:30:00Z'    # 14:00 India time
st, rb = call('POST', f'/admin/targets/run?at={late}', admin)
nb1 = len(notes(seller, 'target.behind'))
behind = notes(seller, 'target.behind')
check('after 11:00: one behind-pace alert for the agency (all its targets behind, in one message, with the need per day)', st == 200 and rb['behind'] >= 4 and nb1 == nb0 + 1 and 'a day' in behind[0]['message'] and 'targets behind' in behind[0]['title'], (st, rb, nb0, nb1, behind[:1]))
check('the account manager is told about their own target', len(notes(finance, 'target.behind')) == nm0 + 1)
call('POST', f'/admin/targets/run?at={next_month}-10T12:00:00Z', admin)
check('the same day again: no second alert', len(notes(seller, 'target.behind')) == nb1)
call('POST', f'/admin/targets/run?at={next_month}-11T08:30:00Z', admin)
check('the next day: told again', len(notes(seller, 'target.behind')) == nb1 + 1)

# ---- weekly summary ----
nw0 = len(notes(admin, 'target.weekly')); nwa0 = len(notes(seller, 'target.weekly'))
wk = f'{next_month}-{12 + int(time.time()) % 14:02d}T08:30:00Z'   # a day not used by an earlier run on the same database
st, rw = call('POST', f'/admin/targets/run?weekly=true&at={wk}', admin)
check('weekly summary: Super admins get MP4 targets, the agency its own', st == 200 and rw['weekly'] >= 2 and len(notes(admin, 'target.weekly')) == nw0 + 1 and len(notes(seller, 'target.weekly')) == nwa0 + 1, (st, rw))
w = notes(admin, 'target.weekly')
check('weekly summary lists the targets with their state', w and 'achieved' in w[0]['message'] and 'behind' in w[0]['message'], w[:1])
call('POST', f'/admin/targets/run?weekly=true&at={wk}', admin)
check('weekly summary once a day', len(notes(admin, 'target.weekly')) == nw0 + 1)
check("only a Super admin may run the alerts", call('POST', '/admin/targets/run', finance)[0] == 403)
check("admin can read an agency's targets", call('GET', f'/admin/targets/agency/{seller_id}', support)[0] == 200)

# ---- email group ----
st, mail = call('GET', '/admin/mail', admin)
check('email group "Sales targets" on Email & alerts', st == 200 and any(g['key'] == 'target' for g in mail['groups']), st)

# clean up the big MP4 targets of this month (other suites read the platform)
call('PUT', '/admin/targets', admin, {'month': month, 'items': [], 'replace': True})
call('PUT', '/admin/targets', admin, {'month': next_month, 'items': [], 'replace': True})
call('PUT', '/targets', seller, {'month': next_month, 'items': [], 'replace': True})
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
