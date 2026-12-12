"""Agency usage (29 Nov 2026): admin sees per feature how many agencies use it (whole platform, follows filters) and which ones.
Normal API with sample data (Development). Usage: python tests/api/usagecheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, sys, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t')
sid = call('GET', '/auth/me', seller)[1]['id']

check('agency refused', call('GET', '/admin/agency-usage', seller)[0] == 403)
st, r = call('GET', '/admin/agency-usage', admin)
check('admin report', st == 200 and r['agencies'] > 10, st)
f = {x['key']: x for x in r['features']}
check('all dimensions there', all(k in f for k in ['wa', 'wa_own', 'mail_own', 'gateway', 'supplier_api', 'website', 'own_api', 'staff', 'suppliers', 'buyers', 'listings', 'sold', 'crm', 'ai']), list(f))
check('subscriptions + advertising dimensions', all(k in f for k in ['paid_plan', 'auto_renew', 'portal_addon', 'api_addon', 'wa_customers', 'price_sub', 'wallet', 'ads_on', 'ads_off', 'ad_points']), list(f))
check('ads on + ads off = every agency', f['ads_on']['agencies'] + f['ads_off']['agencies'] == r['agencies'], (f['ads_on'], f['ads_off']))
check('paid plan = agencies not on Basic', f['paid_plan']['agencies'] == r['agencies'] - next(c['count'] for c in r['plans'] if c['key'] == 'Basic'))
check('plan chips add up to the agencies', sum(p['count'] for p in r['plans']) == r['agencies'], r['plans'])
check('no platform agencies', not any(x['email'].endswith('@platform.m4t') for x in r['rows']))
check('listings: some agencies sell', f['listings']['agencies'] > 0 and f['listings']['total'] >= f['listings']['agencies'], f['listings'])
check('suppliers: handshakes counted', f['suppliers']['agencies'] > 0, f['suppliers'])

# Test Agency - Premium Plus API has staff logins and listings in the sample data
row = next((x for x in r['rows'] if x['id'] == sid), None)
check('seller row with staff + listings + buyers', row and row['v'].get('staff', 0) >= 1 and row['v'].get('listings', 0) >= 10 and row['v'].get('buyers', 0) >= 1, row and row['v'])

st, s = call('GET', '/admin/agency-usage?feature=staff', admin)
check('feature=staff lists only agencies with staff', st == 200 and s['rows'] and all(x['v'].get('staff', 0) > 0 for x in s['rows']) and s['rowsTotal'] == f['staff']['agencies'], s['rowsTotal'])
check('sorted by the feature, most first', [x['v']['staff'] for x in s['rows']] == sorted([x['v']['staff'] for x in s['rows']], reverse=True))
st, n = call('GET', '/admin/agency-usage?feature=staff&not=true', admin)
check('not using = the rest', n['rowsTotal'] + s['rowsTotal'] == r['agencies'] and all('staff' not in x['v'] for x in n['rows']))

st, p = call('GET', '/admin/agency-usage?plan=Basic', admin)
check('plan filter: only Basic, counts follow', all(x['plan'] == 'Basic' for x in p['rows']) and p['agencies'] == next(c['count'] for c in r['plans'] if c['key'] == 'Basic'))
check('Basic agencies have no own API key', next(x for x in p['features'] if x['key'] == 'own_api')['agencies'] == 0)
st, q = call('GET', '/admin/agency-usage?q=Test%20Agency', admin)
check('search', q['agencies'] >= 5 and all('test agency' in x['name'].lower() or 'test' in x['email'] for x in q['rows']), q['agencies'])
st, m = call('GET', '/admin/agency-usage?market=AE', admin)
check('market filter', m['rows'] and all(x['market'] == 'AE' for x in m['rows']))
st, d = call('GET', '/admin/agency-usage?days=365', admin)
check('activity period changes activity counts only', d['days'] == 365 and next(x for x in d['features'] if x['key'] == 'sold')['total'] >= f['sold']['total'])

# finance level: amounts in INR, ordered by the chosen amount
st, fn = call('GET', '/admin/agency-usage?finance=true&sort=fin_sold&days=365', admin)
ff = {x['key']: x for x in fn['features']}
check('finance level: money dimensions', st == 200 and all(k in ff and ff[k]['kind'] == 'money' for k in ['fin_paid_mp4', 'fin_spend', 'fin_fees', 'fin_wallet', 'fin_sold', 'fin_bought']), list(ff))
vals = [x['v'].get('fin_sold', 0) for x in fn['rows']]
check('ordered by sales value, highest first', vals == sorted(vals, reverse=True) and vals[0] > 0, vals[:5])
check('no finance columns without the checkbox', not any(k.startswith('fin_') for k in f))

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
