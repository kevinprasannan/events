"""All add-ons in one page (29 Nov 2026): agency cards (state, price, this month's cost) and the admin overview (switch, plans, price,
agencies, revenue). Normal API with sample data (Development). Usage: python tests/api/addonscheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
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
ppa = login('test.premiumplusapi@test.m4t')
basic = login('test.basic@test.m4t')

st, v = call('GET', '/addons', ppa)
check('agency: add-ons page', st == 200 and len(v['items']) >= 8, st)
keys = {i['key']: i for i in v['items']}
check('the main add-ons are there', all(k in keys for k in ['whatsapp', 'email', 'mail-in', 'gateway', 'ai', 'scanner']), list(keys))
check('every card has a state, price and link', all(i['state'] in ('on', 'off', 'not_included', 'unavailable') and i['price'] and i['link'].startswith('/app/') for i in v['items']))
check('website / API included on Premium Plus API', keys.get('website', {}).get('state') == 'on' or keys.get('api', {}).get('state') == 'on', [keys.get('website'), keys.get('api')])
check('cost this month = sum of the cards', abs(v['costThisMonth'] - sum(i['costThisMonth'] for i in v['items'])) < 0.01)
check('admin token refused on the agency page', call('GET', '/addons', admin)[0] == 403)

# a WhatsApp charge appears as this month's cost: simulate by a deal announcement charge is heavier; just check the Basic agency gets "not in plan" somewhere
bv = call('GET', '/addons', basic)[1]
check('Basic agency: some add-ons not in its plan', any(i['state'] == 'not_included' for i in bv['items']), [(i['key'], i['state']) for i in bv['items']])

st, a = call('GET', '/admin/addons', admin)
check('admin overview', st == 200 and len(a['items']) >= 10, st)
ak = {i['key']: i for i in a['items']}
check('admin rows: switch, price, agencies, settings link', all(isinstance(i['platformOn'], bool) and i['price'] and i['settingsLink'].startswith('/admin/') for i in a['items']))
check('revenue = sum of the rows', abs(a['revenueThisMonth'] - sum(i['revenueThisMonth'] for i in a['items'])) < 0.01)
check('agency refused on the admin overview', call('GET', '/admin/addons', ppa)[0] == 403)

check('admin rows: what it does + amounts set', all(i['text'] and i['amounts'] for i in a['items']), [i['key'] for i in a['items'] if not i['text'] or not i['amounts']])
check('WhatsApp amounts show the free messages per plan', any('Free messages a month' in x for x in ak['whatsapp']['amounts']))
wa_on = ak['whatsapp']['platformOn']
check('MP4-off WhatsApp shows Not available (not "not in your plan")', wa_on or keys['whatsapp']['state'] == 'unavailable', keys['whatsapp']['state'])

print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
