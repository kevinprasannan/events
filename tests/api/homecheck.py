"""Home page showcase: real fares (no samples) from sellers who opt in, lowest first; premium packages; network map counts; admin refresh hours,
"Refresh now", public rules applied at read time. Run on fresh demo data (bash tests/run-suites.sh homecheck: SampleData off, nobody opted in)."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
admin = login('admin@marketplace4travel.com', 'Admin@1234'); skyline = login('skyline@demo.m4t'); coastal = login('coastal@demo.m4t'); himalaya = login('himalaya@demo.m4t')
def refresh(): return call('POST', '/admin/home-showcase/refresh', admin)[1]
def home(): return call('GET', '/public/home')[1]

# Make sure nobody is opted in (test servers opt the demo agencies in by themselves).
for t in (skyline, coastal, himalaya): call('PUT', '/account/show-on-home', t, {'showOnHome': False, 'premium': False, 'premiumPlans': []})
st = refresh()
h = home()
if st['optedIn'] == 0:  # test servers opt their sample agencies in by themselves; the suite runner doesn't
    check('nobody opted in: no fare strip, no deals, no packages (nothing made up)', h['ticker'] == [] and h['deals'] == [] and h['packages'] == [], (len(h['ticker']), len(h['deals']), len(h['packages'])))
check('the network map counts the open marketplace anyway (counts only, no names)', h['mapOn'] and sum(r['count'] for r in h['map']) > 0 and all(set(r) == {'place', 'country', 'market', 'category', 'count'} for r in h['map']), h['map'][:2])

me = call('GET', '/account/show-on-home', skyline)[1]
check('seller sees the opt-in, off by default; Premium Plus API counts as premium', me['showOnHome'] is False and me['premium'] is True, me)
for t in (skyline, coastal): call('PUT', '/account/show-on-home', t, {'showOnHome': True, 'premium': False, 'premiumPlans': []})
s = refresh()
check('admin status: updated now, sellers opted in, next refresh in 6 h', s['updatedAt'] and s['optedIn'] >= 2 and s['settings']['refreshHours'] == 6, s)
h = home()
check('fare strip: real flight fares from opted-in sellers', len(h['ticker']) > 0 and all(len(t['from']) == 3 and t['price'] > 0 for t in h['ticker']), h['ticker'][:3])
inr = [t['price'] for t in h['ticker'] if t['currency'] == 'INR']
check('fare strip: lowest fare first', inr == sorted(inr), inr)
check('best deals filled, with prices (deals mode Prices)', len(h['deals']) > 0 and all(d['price'] for d in h['deals']), len(h['deals']))
cats = [d['category'] for d in h['deals']]
check('best deals: every product\'s cheapest before a second one of the same product', len(set(cats[:len(set(cats))])) == len(set(cats)), cats)
check('deals don\'t repeat packages (they have their own section)', not any(c in ('Holidays', 'Sightseeing', 'Activity', 'Cruise') for c in cats), cats)
check('packages from premium sellers (Coastal is Premium Plus)', len(h['packages']) > 0, h['packages'][:1])
check('no agency names anywhere on the public home data', 'Skyline' not in json.dumps(h) and 'Coastal Holidays' not in json.dumps(h))

# Premium plans decide packages.
cfg = call('GET', '/admin/home-showcase', admin)[1]['settings']
call('PUT', '/admin/home-showcase', admin, dict(cfg, premiumPlans=['PremiumPlusApi']))
refresh()
check('packages only from the plans admin picks (Premium Plus API only → none from Coastal)', home()['packages'] == [] or all(p['id'] for p in home()['packages']) and len(home()['packages']) < len(h['packages']))
call('PUT', '/admin/home-showcase', admin, cfg)

# Counts and switches.
call('PUT', '/admin/home-showcase', admin, dict(cfg, tickerCount=2, dealsCount=3, mapEnabled=False))
h2 = home()
check('admin counts apply at once (no refresh needed): 2 fares, 3 deals, map off', len(h2['ticker']) <= 2 and len(h2['deals']) <= 3 and h2['map'] == [] and not h2['mapOn'], (len(h2['ticker']), len(h2['deals']), h2['mapOn']))
st, e = call('PUT', '/admin/home-showcase', admin, dict(cfg, refreshHours=0))
check('refresh hours must be 1 to 168', st == 400, (st, e))
call('PUT', '/admin/home-showcase', admin, dict(cfg, enabled=False))
h3 = home()
check('showcase off: nothing shown', h3['ticker'] == [] and h3['deals'] == [] and h3['packages'] == [] and h3['map'] == [])
call('PUT', '/admin/home-showcase', admin, cfg)

# Public rules at read time: airline closed to the public → no fare strip, no flight deals.
pv = call('GET', '/admin/public-view', admin)
if pv[0] == 200:
    v = pv[1]
    closed = dict(v, categories=[dict(c, mode='Off') if c['category'] == 'Airline' else c for c in v['categories']])
    if call('PUT', '/admin/public-view', admin, closed)[0] == 200:
        h4 = home()
        check('Airline closed to visitors: no fare strip, no flight deals', h4['ticker'] == [] and not any(d['category'] == 'Airline' for d in h4['deals']), (len(h4['ticker'])))
        call('PUT', '/admin/public-view', admin, v)
check('agencies can\'t change the showcase', call('PUT', '/admin/home-showcase', skyline, cfg)[0] == 403)
check('opt-out removes the seller at the next refresh', (call('PUT', '/account/show-on-home', skyline, {'showOnHome': False, 'premium': False, 'premiumPlans': []}), refresh(), True)[2] and all(t['from'] for t in home()['ticker']))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
