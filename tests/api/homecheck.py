"""Home page showcase (events only): "Upcoming events" from premium sellers who opt in (no fare strip, no travel deals); network map counts;
admin refresh hours, "Refresh now", public rules applied at read time. Run on fresh demo data (bash tests/run-suites.sh homecheck: SampleData off, nobody opted in)."""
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
admin = login('admin@eventgaruda.com', 'Admin@1234'); skyline = login('skyline@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); himalaya = login('himalaya@eventgaruda.com')
def refresh(): return call('POST', '/admin/home-showcase/refresh', admin)[1]
def home(): return call('GET', '/public/home')[1]

# Make sure nobody is opted in (test servers opt the demo agencies in by themselves).
for t in (skyline, coastal, himalaya): call('PUT', '/account/show-on-home', t, {'showOnHome': False, 'premium': False, 'premiumPlans': []})
st = refresh()
h = home()
if st['optedIn'] == 0:  # test servers opt their sample agencies in by themselves; the suite runner doesn't
    check('nobody opted in: no deals, no events (nothing made up)', h['deals'] == [] and h['packages'] == [], (len(h['deals']), len(h['packages'])))
check('the network map counts the open network anyway (counts only, no names)', h['mapOn'] and sum(r['count'] for r in h['map']) > 0 and all(set(r) == {'place', 'country', 'market', 'category', 'count'} for r in h['map']), h['map'][:2])
check('no fare strip any more (events only)', 'ticker' not in h, list(h))

me = call('GET', '/account/show-on-home', skyline)[1]
check('seller sees the opt-in, off by default; Premium Plus API counts as premium', me['showOnHome'] is False and me['premium'] is True, me)
for t in (skyline, coastal): call('PUT', '/account/show-on-home', t, {'showOnHome': True, 'premium': False, 'premiumPlans': []})
s = refresh()
check('admin status: updated now, sellers opted in, next refresh in 6 h', s['updatedAt'] and s['optedIn'] >= 2 and s['settings']['refreshHours'] == 6, s)
h = home()
titles = [p.get('title') for p in h['packages']]
check('upcoming events from the premium sellers who opted in (comedy night + festival)', len(h['packages']) >= 2 and all(p['category'] == 'Event' for p in h['packages'])
      and any(t.startswith('The Big Laugh') for t in titles) and any(t.startswith('Sunset Beats') for t in titles), titles)
check('events are not repeated as deals', h['deals'] == [], h['deals'][:2])
check('no agency names anywhere on the public home data', 'Skyline' not in json.dumps(h) and 'Coastal Beach Festivals' not in json.dumps(h))

# Premium plans decide which sellers' events show.
cfg = call('GET', '/admin/home-showcase', admin)[1]['settings']
call('PUT', '/admin/home-showcase', admin, dict(cfg, premiumPlans=['PremiumPlusApi']))
refresh()
t2 = [p.get('title') for p in home()['packages']]
check('only the plans admin picks (Premium Plus API = Skyline only, not Coastal)', any(t.startswith('The Big Laugh') for t in t2) and not any(t.startswith('Sunset Beats') for t in t2), t2)
call('PUT', '/admin/home-showcase', admin, cfg)
refresh()

# Counts and switches.
call('PUT', '/admin/home-showcase', admin, dict(cfg, packagesCount=1, mapEnabled=False))
h2 = home()
check('admin counts apply at once (no refresh needed): 1 event, map off', len(h2['packages']) == 1 and h2['map'] == [] and not h2['mapOn'], (len(h2['packages']), h2['mapOn']))
st, e = call('PUT', '/admin/home-showcase', admin, dict(cfg, refreshHours=0))
check('refresh hours must be 1 to 168', st == 400, (st, e))
call('PUT', '/admin/home-showcase', admin, dict(cfg, enabled=False))
h3 = home()
check('showcase off: nothing shown', h3['deals'] == [] and h3['packages'] == [] and h3['map'] == [])
call('PUT', '/admin/home-showcase', admin, cfg)

# Public rules at read time: events closed to the public -> none on the home page.
pv = call('GET', '/admin/public-view', admin)
if pv[0] == 200:
    v = pv[1]
    closed = dict(v, categories=[dict(c, mode='Off') if c['category'] == 'Event' else c for c in v['categories']])
    if call('PUT', '/admin/public-view', admin, closed)[0] == 200:
        h4 = home()
        check('events closed to visitors: none on the home page', h4['packages'] == [], len(h4['packages']))
        call('PUT', '/admin/public-view', admin, v)
check('agencies can\'t change the showcase', call('PUT', '/admin/home-showcase', skyline, cfg)[0] == 403)
call('PUT', '/account/show-on-home', skyline, {'showOnHome': False, 'premium': False, 'premiumPlans': []}); refresh()
check('opt-out removes the seller at the next refresh', not any(p.get('title', '').startswith('The Big Laugh') for p in home()['packages']))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
