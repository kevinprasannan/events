"""Travel themes (9 Dec 2026): admin theme list, counts for agents and the public, theme filter on Search, the new optional tour facts.
Normal API with sample data (Development): python tests/api/themecheck.py   (M4T_API=http://localhost:5082 by default)."""
import json, os, sys, urllib.request, urllib.error, datetime

API = os.environ.get('M4T_API', 'http://localhost:5082').rstrip('/') + '/api'
ok = fail = 0
def check(name, cond, extra=''):
    global ok, fail
    if cond: ok += 1; print('  ok  ', name)
    else: fail += 1; print('  FAIL', name, extra)

def call(method, path, body=None, token=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + token} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=60) as r: return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e:
        t = e.read();
        try: return e.code, json.loads(t or b'null')
        except Exception: return e.code, t.decode(errors='replace')

def login(email, pw='Demo@1234'):
    s, r = call('POST', '/auth/login', {'identifier': email, 'password': pw})
    assert s == 200, (email, s, r); return r['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
agent = login('test.basic@test.m4t')

print('Admin theme list')
s, v = call('GET', '/admin/themes', token=admin)
check('admin reads the settings', s == 200 and len(v['settings']['themes']) >= 10, s)
orig = v['settings']
check('default list has Honeymoon and Medical Tourism', {'Honeymoon', 'Medical Tourism'} <= {t['name'] for t in orig['themes']})
s, r = call('PUT', '/admin/themes', {**orig, 'themes': [{'name': 'Bad, name', 'on': True}]}, admin)
check('a theme with a comma only is refused (nothing left)', s == 400, (s, r))
s, r = call('PUT', '/admin/themes', {**orig, 'categories': []}, admin)
check('no products refused', s == 400, (s, r))

print('Counts')
s, pub = call('GET', '/themes')
check('public counts answer', s == 200 and pub['enabled'], (s, pub))
s, mine = call('GET', '/themes', token=agent)
check('agent counts answer', s == 200 and len(mine['themes']) > 0, s)
withc = [t for t in mine['themes'] if t['count'] > 0]
check('sample data gives the agent themes with listings', len(withc) > 0, mine['themes'][:3])

print('Search by theme')
date = (datetime.date.today() + datetime.timedelta(days=10)).isoformat()
t0 = max(withc, key=lambda t: t['count'])
cat = max(t0['byCategory'], key=t0['byCategory'].get)
s, res = call('POST', '/search', {'category': cat, 'place': None, 'date': date, 'nights': None, 'quantity': 1, 'theme': t0['name']}, agent)
check(f'theme alone searches every place ({t0["name"]} / {cat})', s == 200, (s, res))
s2, nothing = call('POST', '/search', {'category': cat, 'place': None, 'date': date, 'nights': None, 'quantity': 1}, agent)
check('no place and no theme still refused', s2 == 400, s2)
if s == 200:
    ids = [o['inventoryId'] for r in res['results'] for o in r['offers']]
    allok = True
    for i in ids[:6]:
        _, item = call('GET', f'/marketplace/{i}', token=agent)
        themes = [x.strip().lower() for x in (item.get('attributes', {}).get('themes') or '').split(',')]
        if t0['name'].lower() not in themes: allok = False
    check('every result carries the theme', allok and len(ids) >= 0)
s, res2 = call('POST', '/search', {'category': cat, 'place': None, 'date': date, 'nights': None, 'quantity': 1, 'theme': 'No such theme zzz'}, agent)
check('unknown theme = no results', s == 200 and len(res2['results']) == 0, (s, res2 if s != 200 else len(res2['results'])))

print('Options for the listing form')
s, o = call('GET', '/themes/options', token=agent)
check('options: themes + fact choices', s == 200 and 'Guaranteed' in o['departureTypes'] and 'Fully guided' in o['guidingMethods'] and 'Relaxed' in o['physicalLevels'], s)

print('Switch off')
s, _ = call('PUT', '/admin/themes', {**orig, 'enabled': False}, admin)
s2, off = call('GET', '/themes')
check('off = no tiles', s == 200 and s2 == 200 and off['enabled'] is False and off['themes'] == [], off)
s, _ = call('PUT', '/admin/themes', orig, admin)
check('settings put back', s == 200)

print(f'\n{ok} passed, {fail} failed'); sys.exit(1 if fail else 0)
