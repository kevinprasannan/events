"""CRM usage pricing (owner, 28 Nov 2026: "CRM usage based amount + usage cost"; chose leads, emails, staff seats and automation, a free amount per
plan each month then the Wallet & Services wallet, nothing blocked when the wallet is empty (due + reminder), off until admin sets prices).
Run on a normally started API with sample data: python tests/api/crmbillingcheck.py
"""
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=120) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234'); ag = login('test.premiumplusapi@test.m4t')
me = call('GET', '/auth/me', ag)[1]; aid = me['id']
st, s0 = call('GET', '/admin/crm-billing', admin)
check('admin reads the settings (off by default, placeholder prices)', st == 200 and 'settings' in s0 and s0['settings']['leads']['price'] > 0, s0)
orig = s0['settings']
if not orig['enabled']:
    st, c = call('GET', '/crm/usage', ag)
    check('off: the agency sees it switched off', st == 200 and c['enabled'] is False, c)

# Everything chargeable for the test: no free amount, simple prices.
zero = {k: 0 for k in ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']}
test = {**orig, 'enabled': True, 'remind': True, 'leads': {'price': 10, 'free': zero}, 'emails': {'price': 1, 'free': zero},
        'seats': {'price': 50, 'free': zero}, 'automation': {'price': 0.5, 'free': zero}}
check('agencies cannot change the prices', call('PUT', '/admin/crm-billing', ag, test)[0] == 403)
st, bad = call('PUT', '/admin/crm-billing', admin, {**test, 'leads': {'price': -1, 'free': zero}})
check('a price below 0 is refused', st == 400, (st, bad))
st, _ = call('PUT', '/admin/crm-billing', admin, test)
check('admin switches it on', st == 200)

# Two new own leads this month.
t = int(time.time())
for i in range(2):
    st, nl = call('POST', '/crm/leads', ag, {'title': f'Billing test {t}-{i}', 'contactName': 'Bill Test', 'contactPhone': f'+91 90000 {t % 100000:05d}', 'source': 'Phone'})
    check(f'lead {i + 1} added', st in (200, 201), (st, nl))
st, c1 = call('GET', '/crm/usage', ag)
lead = next(l for l in c1['lines'] if l['key'] == 'leads')
check('usage counts the new leads (no free amount: all billable)', c1['enabled'] and lead['used'] >= 2 and lead['billable'] == lead['used'] and lead['price'] == 10, lead)
check('four kinds: leads, emails, seats, automation', [l['key'] for l in c1['lines']] == ['leads', 'emails', 'seats', 'automation'], c1['lines'])

# Empty wallet: nothing is charged, everything is due, the agency is reminded.
w = c1['wallet']
if w > 0: call('POST', f'/admin/deals/accounts/{aid}/adjust', admin, {'amount': -w, 'note': 'crm billing test: empty wallet'})
st, r = call('POST', '/admin/crm-billing/run', admin)
st, c2 = call('GET', '/crm/usage', ag)
check('empty wallet: nothing charged now, the amount is due', c2['wallet'] == 0 and c2['due'] > 0, c2)
notes = call('GET', '/notifications', ag)[1]
items = notes if isinstance(notes, list) else (notes or {}).get('items', [])
check('the agency is reminded to top up', any(n.get('type') == 'crm.usage_due' for n in items), [n.get('type') for n in items[:8]])
st, still = call('GET', '/crm/leads?folder=open', ag)
check('nothing is blocked: the CRM still works', st == 200)

# Top up exactly what is due: it is charged on the next run and nothing is due after.
due = c2['due']
call('POST', f'/admin/deals/accounts/{aid}/adjust', admin, {'amount': due, 'note': 'crm billing test: top up'})
call('POST', '/admin/crm-billing/run', admin)
st, c3 = call('GET', '/crm/usage', ag)
check('after top-up: charged from the wallet, nothing due', c3['due'] == 0 and abs(c3['wallet']) < 0.001 and c3['charged'] >= due, c3)
usage = call('GET', f'/admin/deals/accounts/{aid}/usage', admin)[1]
crm_rows = [x for x in (usage or []) if x.get('kind') == 'Crm']
check('the charge is on the Wallet & Services statement as "CRM usage"', len(crm_rows) > 0 and crm_rows[0]['description'].startswith('CRM '), (usage or [])[:3])

# Charged once: another run with no new use charges nothing more.
before = c3['charged']
call('POST', f'/admin/deals/accounts/{aid}/adjust', admin, {'amount': 500, 'note': 'crm billing test: spare'})
call('POST', '/admin/crm-billing/run', admin)
st, c4 = call('GET', '/crm/usage', ag)
check('each unit is charged once', c4['charged'] == before and abs(c4['wallet'] - 500) < 0.001, (before, c4['charged'], c4['wallet']))

st, a = call('GET', '/admin/crm-billing', admin)
row = next((x for x in a['agencies'] if x['agencyId'] == aid), None)
check('admin sees the agency with its usage and what was charged', row is not None and row['leads'] >= 2 and row['charged'] == before, row)
st, one = call('GET', f'/admin/crm-billing/{aid}', admin)
check('admin opens one agency', st == 200 and one['charged'] == before, one)

# Back as it was.
call('PUT', '/admin/crm-billing', admin, orig)
call('POST', f'/admin/deals/accounts/{aid}/adjust', admin, {'amount': -500 + w, 'note': 'crm billing test: wallet back'})
st, c5 = call('GET', '/crm/usage', ag)
check('switched off again: the agency sees it off', c5['enabled'] is orig['enabled'], c5['enabled'])

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
