"""Trip & payment tracker placeholder (29 Nov 2026): admin on / off + plans + app address; agency on / off; shown in Agency usage.
Normal API with sample data (Development). Usage: python tests/api/triptrackcheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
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
ag = login('test.premiumplusapi@test.m4t')
basic = login('test.basic@test.m4t')
aid = call('GET', '/auth/me', ag)[1]['id']

all_plans = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
check('off: agency sees why', call('PUT', '/admin/trip-tracker', admin, {'enabled': False, 'plans': all_plans})[0] == 200 and not call('GET', '/trip-tracker', ag)[1]['available'])
check('off: switching on refused', call('PUT', '/trip-tracker', ag, {'on': True})[0] == 400)
check('bad address refused', call('PUT', '/admin/trip-tracker', admin, {'enabled': True, 'plans': all_plans, 'appUrl': 'javascript:alert(1)'})[0] == 400)
st, v = call('PUT', '/admin/trip-tracker', admin, {'enabled': True, 'plans': ['PremiumPlus', 'PremiumPlusApi'], 'appUrl': None, 'note': 'Coming in December'})
check('admin saves', st == 200 and v['settings']['enabled'], v)
check('plan not included: Basic agency sees why', call('GET', '/trip-tracker', basic)[1]['whyNot'] == 'Not included in your plan.')
st, r = call('PUT', '/trip-tracker', ag, {'on': True})
check('agency switches on (being built, no app yet)', st == 200 and r['view']['on'] and not r['view']['ready'] and r['view']['note'] == 'Coming in December', r)
check('admin counts it', call('GET', '/admin/trip-tracker', admin)[1]['agenciesOn'] >= 1)
u = call('GET', '/admin/agency-usage?feature=trip_tracker', admin)[1]
check('Agency usage lists it', any(x['id'] == aid for x in u['rows']), u['rowsTotal'])
call('PUT', '/admin/trip-tracker', admin, {'enabled': True, 'plans': ['PremiumPlus', 'PremiumPlusApi'], 'appUrl': 'https://tracker.example.com'})
check('app address → open button', call('GET', '/trip-tracker', ag)[1]['appUrl'] == 'https://tracker.example.com')
check('settings hub status', call('GET', '/account/settings-hub', ag)[1].get('trip-tracker', {}).get('state') == 'on')
check('agency switches off', call('PUT', '/trip-tracker', ag, {'on': False})[1]['view']['on'] is False)
call('PUT', '/admin/trip-tracker', admin, {'enabled': False, 'plans': all_plans})

# products + payment settings
check('enabled without products refused', call('PUT', '/admin/trip-tracker', admin, {'enabled': True, 'plans': all_plans, 'products': []})[0] == 400)
check('paid without a price refused', call('PUT', '/admin/trip-tracker', admin, {'enabled': True, 'plans': all_plans, 'products': ['Holidays'], 'pricing': 'per_booking', 'price': 0})[0] == 400)
st, v = call('PUT', '/admin/trip-tracker', admin, {'enabled': True, 'plans': all_plans, 'products': ['Holidays', 'Sightseeing'], 'pricing': 'per_booking', 'price': 25, 'freePerPlan': {'PremiumPlusApi': 10}})
check('admin saves products + per-booking price', st == 200 and v['settings']['products'] == ['Holidays', 'Sightseeing'] and v['settings']['price'] == 25, v)
a = call('GET', '/trip-tracker', ag)[1]
check('agency sees products and its price (10 free, then 25)', a['products'] == ['Holidays', 'Sightseeing'] and '10 free' in a['priceText'] and '25' in a['priceText'], a)
check('add-ons card shows the tracker price', any(i['key'] == 'trip-tracker' and '25' in i['price'] for i in call('GET', '/addons', ag)[1]['items']))
call('PUT', '/admin/trip-tracker', admin, {'enabled': False, 'plans': all_plans, 'products': ['Holidays']})

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
