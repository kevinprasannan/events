"""Car / transfer maps and approximate fares (23 Nov 2026): distance carries the map positions, approximate fares per vehicle type
from the admin km rates (agents and public; not on agency websites; admin switch), a point picked on the map ("… @lat,lng")
is used for the distance and the city, and naming a picked point (/places/reverse).
Run on fresh demo data: python tests/api/transfermapcheck.py
"""
import json, sys, urllib.request as u, urllib.error
from datetime import datetime, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']

admin, globe = login('admin@marketplace4travel.com', 'Admin@1234'), login('globe@demo.m4t')
at = (datetime.now() + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0).isoformat()
q = {'from': 'Goa Mopa Airport (GOX)', 'to': 'Calangute', 'pickupAt': at, 'adults': 2, 'children': 0, 'infants': 0, 'bags': 2, 'return': False}

st, r = call('POST', '/search/transfers', globe, q)
d = r.get('distance') or {}
check('distance has the map positions of pickup and drop', st == 200 and abs(d.get('fromLat', 0) - 15.7) < 0.3 and abs(d.get('toLat', 0) - 15.5) < 0.3 and d.get('fromLng') and d.get('toLng'), d)
ap = r.get('approx') or []
check('approximate fares per vehicle type, cheapest first', len(ap) >= 3 and ap == sorted(ap, key=lambda a: a['price']) and all(a['currency'] == 'INR' and a['price'] > 0 for a in ap), ap)
s = call('GET', '/admin/transfers/settings', admin)[1]
sedan = next(x for x in s['suggestRates'] if x['type'] == 'Sedan')
km = -(-d['km'] // 1)
want = round(max(sedan['minFare'], sedan['baseFare'] + sedan['perKm'] * km) / 10) * 10
got = next((a for a in ap if a['type'] == 'Sedan'), None)
check('sedan approx = base + per km x km (admin km rates)', got and abs(got['price'] - want) <= 10, (got, want, d['km']))
st, r2 = call('POST', '/search/transfers', globe, {**q, 'return': True, 'returnAt': (datetime.now() + timedelta(days=5)).replace(hour=18, minute=0, second=0, microsecond=0).isoformat()})
g2 = next((a for a in r2.get('approx') or [] if a['type'] == 'Sedan'), None)
check('return trip doubles the approx fare', g2 and got and abs(g2['price'] - 2 * got['price']) <= 10, (g2, got))
st, big = call('POST', '/search/transfers', globe, {**q, 'adults': 10, 'bags': 6})
check('big group: small cars need several vehicles, too small types left out', all(a['vehicles'] <= 3 for a in big.get('approx') or []) and any(a['vehicles'] == 1 and a['seats'] >= 10 for a in big.get('approx') or []), big.get('approx'))

st, pub = call('POST', '/public/search/transfers', None, q)
check('public search shows the approx fares too', st == 200 and len(pub.get('approx') or []) >= 3, (st, pub if st != 200 else pub.get('approx')))
st, po = call('POST', '/sites/wanderlust/search/transfers', None, q)
check('agency website: no MP4 approx fares (own prices only)', st != 200 or not po.get('approx'), (st, po.get('approx') if st == 200 else po))

# A point picked on the map
st, rv = call('GET', '/places/reverse?lat=15.5440&lng=73.7550')
check('naming a picked point: near the closest known place', st == 200 and 'Calangute' in rv['address'] or 'Goa' in (rv or {}).get('address', ''), (st, rv))
pin = f"{rv['address']} @15.54400,73.75500"
st, r3 = call('POST', '/search/transfers', globe, {**q, 'to': pin})
d3 = r3.get('distance') or {}
check('a picked point is used for the distance (exact position)', st == 200 and abs(d3.get('toLat', 0) - 15.544) < 0.0001 and abs(d3.get('toLng', 0) - 73.755) < 0.0001 and d3.get('km', 0) > 0, (st, d3))
check('a picked point gets the city of the nearest place', d3.get('toCity') in ('Goa', 'Calangute', 'North Goa') or (d3.get('toCity') or '').endswith('Goa'), d3)
st, bare = call('POST', '/search/transfers', globe, {**q, 'to': 'Somewhere @15.49000,73.82000'})
check('a pin with an unknown name still has a distance', st == 200 and (bare.get('distance') or {}).get('km', 0) > 0, (st, bare.get('distance')))
check('bad position refused', call('GET', '/places/reverse?lat=95&lng=10')[0] == 400)

# Admin switch
call('PUT', '/admin/transfers/settings', admin, {**s, 'showApprox': False, 'googleKey': None})
st, off = call('POST', '/search/transfers', globe, q)
check('admin switch off: no approx fares (km and map stay)', st == 200 and not off.get('approx') and (off.get('distance') or {}).get('km'), off.get('approx'))
call('PUT', '/admin/transfers/settings', admin, {**s, 'showApprox': True, 'googleKey': None})
check('switch back on', bool(call('POST', '/search/transfers', globe, q)[1].get('approx')))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
