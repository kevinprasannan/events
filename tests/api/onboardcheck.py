"""Agency onboarding (owner, 26 Nov 2026: "how do you know about this platform" + "agency need to map account manager"): the sign-up
question (admin options, compulsory, Other + text, joined by a referral = referred by an agency), account managers (admin team members),
auto-assign (in turn / by market), the agency sees its manager, the manager gets its agencies' alerts, filters, report, who may change what.
Run on a normally started API (Onboarding:RequireSource on). Usage: python tests/api/onboardcheck.py
"""
import json, sys, random, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:200]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def notes(t):
    n = call('GET', '/notifications', t)[1]
    return n.get('items', n) if isinstance(n, dict) else n
admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t')

def confirm_signup(st, r, email, pw):
    """Sign-up email check (28 Nov 2026): a new agency must click the link in its email first; the test confirms it as an admin and logs in."""
    if st == 202 and 'sent a link' in json.dumps(r):
        adm = login('admin@marketplace4travel.com', 'Admin@1234')
        uid = next(x['id'] for x in call('GET', '/admin/users?q=' + email, adm)[1]['items'] if x['email'] == email)
        call('POST', f'/admin/users/{uid}/confirm-email', adm)
        return call('POST', '/auth/login', b={'identifier': email, 'password': pw})
    return st, r

def register(source=None, text=None, ref=None, market='IN'):
    n = random.randint(10_000_000, 99_999_999)
    phone = {'IN': f'+91 9{n}1', 'AE': f'+971 5{n}', 'US': f'+1 2{n}9'}[market]
    st, r = call('POST', '/auth/register', b={'businessType': 'Agency', 'interest': {'wants': 'buy'}, 'title': 'Mr.', 'firstName': 'Onboard', 'lastName': 'Test', 'agencyName': f'Onboard Travels {n}', 'email': f'onboard{n}@example.com',
        'phone': phone, 'password': 'Demo@12345', 'city': 'Kochi', 'country': 'India', 'gstNumber': None, 'referralCode': ref, 'marketCode': market, 'heardFrom': source, 'heardFromText': text})
    return confirm_signup(st, r, f'onboard{n}@example.com', 'Demo@12345')

# ---- the sign-up question ----
st, o = call('GET', '/public/heard-from')
check('public: sign-up options, "Other" last, compulsory', st == 200 and o['sources'][-1] == 'Other' and 'Google search' in o['sources'] and o['required'], o)
st, r = register()
check('sign-up without an answer is refused', st == 400 and 'know about' in json.dumps(r), (st, r))
st, r = register('Google search')
check('sign-up with an option', st == 200 and r['user']['heardFrom'] == 'Google search', (st, r))
st, r = register('Other')
check('"Other" needs the text', st == 400, (st, r))
st, r = register('Other', 'Travel fair in Kochi')
check('"Other" with text kept', st == 200 and r['user']['heardFrom'] == 'Other' and r['user']['heardFromText'] == 'Travel fair in Kochi', (st, r))
st, r = register('My cousin told me')
check('an unknown answer is kept as Other + text', st == 200 and r['user']['heardFrom'] == 'Other' and r['user']['heardFromText'] == 'My cousin told me', (st, r))
st, me = call('GET', '/auth/me', seller)
ref = (me or {}).get('referralCode')
if ref:
    st, r = register(None, None, ref)
    check('joined by a referral code: no answer needed, "Referred by an agency"', st == 200 and r['user']['heardFrom'] == 'Referred by an agency', (st, r))

# ---- admin team: two managers, a read-only admin ----
def member(role):
    n = random.randint(10_000_000, 99_999_999)
    st, m = call('POST', '/admin/team', admin, {'firstName': f'Mgr{role}', 'lastName': str(n), 'email': f'mgr{n}@m4t.test', 'phone': f'9{n}7', 'password': 'Manager@123', 'role': role})
    return m, login(m['email'], 'Manager@123')
m1, t1 = member('Support'); m2, t2 = member('Finance'); ro, tro = member('ReadOnly')
st, ms = call('GET', '/admin/onboarding/managers', admin)
check('managers = admin team members with their agency counts', st == 200 and {m1['id'], m2['id']} <= {m['id'] for m in ms} and all('agencies' in m for m in ms), (st, ms))

# ---- settings ----
st, old = call('GET', '/admin/onboarding/settings', admin)
check('settings readable', st == 200 and old['autoAssign'] in ('off', 'turn', 'market'), old)
check('only a Super admin saves the settings', call('PUT', '/admin/onboarding/settings', t1, old)[0] == 403)
st, s = call('PUT', '/admin/onboarding/settings', admin, {**old, 'sources': ['Google search', 'IATA meet-up', 'Other', 'google search'], 'autoAssign': 'turn', 'pool': [m1['id'], m2['id']], 'alertManager': True, 'showToAgency': True})
check('options saved: duplicates dropped, "Other" always last', st == 200 and s['sources'] == ['Google search', 'IATA meet-up', 'Other'], (st, s))
check('in turn needs managers', call('PUT', '/admin/onboarding/settings', admin, {**s, 'pool': []})[0] == 400)
check('the new option is on the sign-up form', 'IATA meet-up' in call('GET', '/public/heard-from')[1]['sources'])

# ---- auto-assign in turn ----
got = []
for _ in range(2):
    st, r = register('IATA meet-up')
    got.append((r or {}).get('user', {}).get('accountManagerId'))
check('in turn: new sign-ups get managers from the pool, spread over both', st == 200 and set(got) == {m1['id'], m2['id']}, got)
mine = next(i for i, g in enumerate(got) if g == m1['id'])
check('the manager is told about the new agency', any(n['type'] == 'manager.assigned' for n in notes(t1)), [n['type'] for n in notes(t1)][:5])

# ---- by market ----
call('PUT', '/admin/onboarding/settings', admin, {**s, 'autoAssign': 'market', 'byMarket': {'AE': m2['id']}, 'pool': [m1['id']]})
st, r = register('Google search', market='AE')
check('by market: a UAE sign-up goes to the UAE manager', st == 200 and r['user']['accountManagerId'] == m2['id'], (st, r and r.get('user', {}).get('accountManagerId')))
st, r = register('Google search', market='IN')
check('by market: no manager for India -> in turn', st == 200 and r['user']['accountManagerId'] == m1['id'], (st, r and r.get('user', {}).get('accountManagerId')))
agency = r['user']; ta = r['token']

# ---- the agency sees its manager ----
st, mg = call('GET', '/account/manager', ta)
check('agency sees its account manager (name, email, phone, WhatsApp)', st == 200 and mg and mg['id'] == m1['id'] and mg['email'] == m1['email'] and mg['phone'].startswith('+') and mg['whatsApp'], (st, mg))

# ---- admin sets / changes the manager ----
check('a read-only admin can\'t change the manager', call('PUT', f"/admin/users/{agency['id']}/manager", tro, {'managerId': m2['id']})[0] == 403)
check('an agency can\'t use the admin call', call('PUT', f"/admin/users/{agency['id']}/manager", ta, {'managerId': m2['id']})[0] == 403)
st, uu = call('PUT', f"/admin/users/{agency['id']}/manager", admin, {'managerId': m2['id'], 'heardFrom': 'Other', 'heardFromText': 'Admin corrected'})
check('admin moves the agency to another manager and corrects the source', st == 200 and uu['accountManagerId'] == m2['id'] and uu['heardFromText'] == 'Admin corrected', (st, uu))
check('the new manager is told', any(n['type'] == 'manager.assigned' and agency['agencyName'] in n['title'] for n in notes(t2)))
check('the old manager is told it moved', any(n['type'] == 'manager.removed' for n in notes(t1)))
check('the agency is told who its manager is', any(n['type'] == 'account.manager' for n in notes(ta)))
check('a disabled / unknown admin can\'t be the manager', call('PUT', f"/admin/users/{agency['id']}/manager", admin, {'managerId': 999999})[0] == 400)

# ---- the manager gets the agency's alerts ----
call('PUT', f"/admin/users/{agency['id']}", admin, {'status': 'Suspended', 'reason': 'Onboarding test'})
check('the agency\'s suspension alert goes to its manager', any(n['type'] == 'manager.account.suspended' and agency['agencyName'] in n['title'] for n in notes(t2)), [n['type'] for n in notes(t2)][:6])
call('PUT', f"/admin/users/{agency['id']}", admin, {'status': 'Active'})
check('... and the reactivation', any(n['type'] == 'manager.account.activated' for n in notes(t2)))

# ---- filters + report ----
q = call('GET', f"/admin/users?manager={m2['id']}&pageSize=200", admin)[1]
check('Agents filter by manager', any(x['id'] == agency['id'] for x in q['items']) and all(x['accountManagerId'] == m2['id'] for x in q['items']), q['total'])
q = call('GET', '/admin/users?manager=me&pageSize=200', t2)[1]
check('"My agencies" for the logged-in manager', any(x['id'] == agency['id'] for x in q['items']) and all(x['accountManagerId'] == m2['id'] for x in q['items']))
q = call('GET', '/admin/users?manager=none&pageSize=200', admin)[1]
check('filter: no manager', q['total'] > 0 and all(x['accountManagerId'] is None for x in q['items']))
q = call('GET', '/admin/users?source=IATA%20meet-up&pageSize=200', admin)[1]
check('filter by source', q['total'] >= 2 and all(x['heardFrom'] == 'IATA meet-up' for x in q['items']), q['total'])
q = call('GET', '/admin/users?source=none&pageSize=10', admin)[1]
check('filter: source not asked (agencies from before)', q['total'] > 0 and all(x['heardFrom'] is None for x in q['items']))
st, rep = call('GET', '/admin/onboarding/report', admin)
row = next((x for x in rep['byManager'] if x['key'] == str(m2['id'])), None) if st == 200 else None
check('report by manager', row is not None and row['agencies'] >= 2 and row['active'] >= 1, row)
src = next((x for x in rep['bySource'] if x['key'] == 'IATA meet-up'), None) if st == 200 else None
check('report by source + "not asked" row + unassigned count', src and src['agencies'] >= 2 and any(x['key'] == '' for x in rep['bySource']) and rep['unassigned'] > 0, (src, rep and rep.get('unassigned')))
check('agencies can\'t read the report', call('GET', '/admin/onboarding/report', seller)[0] == 403)

# ---- switches ----
call('PUT', '/admin/onboarding/settings', admin, {**s, 'showToAgency': False, 'autoAssign': 'off'})
check('"show the manager to agencies" off: hidden', call('GET', '/account/manager', ta)[1] is None)
st, r = register('Google search')
check('auto-assign off: no manager', st == 200 and r['user']['accountManagerId'] is None, r and r.get('user', {}).get('accountManagerId'))
call('PUT', '/admin/onboarding/settings', admin, {**s, 'sourceRequired': False})
st, r = register()
check('not compulsory: sign-up without an answer', st == 200 and r['user']['heardFrom'] is None, (st, r))
call('PUT', '/admin/onboarding/settings', admin, old)  # back as it was
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
