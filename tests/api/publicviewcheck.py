"""What the public sees (owner, 21 Nov 2026): per category Off / Teaser / Full, teaser length, deals on the home page.
Run on fresh demo data (run-suites.sh starts the API with PublicView__Default=Full, so this suite sets Teaser itself)."""
import datetime as dt, json, urllib.request as u, urllib.error
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, (json.loads(body) if body else None)
        except ValueError: return e.code, None
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
buyer = login('buyer@demo.m4t')
day = (dt.date.today() + dt.timedelta(days=3)).isoformat()
d20 = (dt.date.today() + dt.timedelta(days=20)).isoformat()
bus_q = {'from': 'Bengaluru', 'to': 'Goa', 'date': day, 'seats': 1}
fl_q = {'tripType': 'OneWay', 'legs': [{'from': 'DEL', 'to': 'DXB', 'date': d20}], 'adults': 1, 'children': 0, 'infants': 0, 'cabin': 'Economy'}
tour_q = {'category': 'Sightseeing', 'place': 'Goa', 'date': day, 'nights': None, 'quantity': 1}

st, s0 = call('GET', '/admin/public-view', admin)
check('admin reads the settings: 11 categories', st == 200 and len(s0['categories']) == 11, s0)
st, _ = call('GET', '/admin/public-view', buyer)
check('agents cannot read admin settings', st == 403, st)
st, _ = call('PUT', '/admin/public-view', buyer, s0)
check('agents cannot change them', st == 403, st)

# ---- Full: what agents see is reachable for visitors too (minus the supplier) ----
st, full_bus = call('POST', '/public/search/buses', None, bus_q)
check('Full: public bus search shows all buses with seat types', st == 200 and len(full_bus['buses']) >= 3 and not full_bus.get('teaser') and full_bus['buses'][0]['seatTypes'], (st, full_bus))

# ---- Teaser ----
teaser = {'categories': [{'category': c['category'], 'mode': 'Teaser'} for c in s0['categories']], 'teaserResults': 2, 'dealsOnHome': 3}
st, s1 = call('PUT', '/admin/public-view', admin, teaser)
check('admin sets Teaser, 2 results, 3 deals', st == 200 and all(c['mode'] == 'Teaser' for c in s1['categories']) and s1['teaserResults'] == 2 and s1['dealsOnHome'] == 3, s1)
st, v = call('GET', '/public/search/view')
check('visitors read the modes', st == 200 and all(c['mode'] == 'Teaser' for c in v['categories']), v)

st, tb = call('POST', '/public/search/buses', None, bus_q)
bs = tb['buses'] if st == 200 else []
check('Teaser bus: only 2, the rest counted', st == 200 and len(bs) == 2 and tb['teaser'] and tb['more'] == len(full_bus['buses']) - 2, (st, tb and {k: tb[k] for k in ('teaser', 'more')}))
check('Teaser bus: no supplier / operator, seats left, seat types, seat map or cancellation', all(b['sellerName'] is None and b['trust'] is None and b['seatsLeft'] == -1 and b['operator'] is None and not b['seatTypes']
      and not b['hasSeatMap'] and not b['cancellation'] and len(b['boarding']) <= 1 for b in bs), bs)
check('Teaser bus: cheapest first, "from" price kept', bs and bs[0]['fromPrice'] is not None and bs[0]['fromPrice'] <= bs[1]['fromPrice'], [b['fromPrice'] for b in bs])
check('Teaser: cannot book', st == 200 and not tb['canBook'])

st, ab = call('POST', '/search/buses', buyer, bus_q)
check('agents still see every bus with details', st == 200 and len(ab['buses']) >= 3 and ab['buses'][0]['seatTypes'] and not ab.get('teaser'), st)

st, fl = call('POST', '/public/flights/search', None, fl_q)
flights = fl['legs'][0]['flights'] if st == 200 else []
check('Teaser flights: at most 2 flights, one offer each', st == 200 and fl['teaser'] and 0 < len(flights) <= 2 and all(len(f['offers']) == 1 for f in flights), (st, fl))
check('Teaser flights: no seller, seats left or refund terms', all(o['sellerName'] is None and o['seatsLeft'] is None and o['seatsTotal'] is None and o['refund'] is None
      for f in flights for o in f['offers']), flights)
st, routes = call('GET', '/public/flights/routes')
check('Teaser flight routes: no seat counts', st == 200 and routes and all(r['seats'] == 0 for r in routes), routes[:2] if routes else routes)

st, tr = call('POST', '/public/search', None, tour_q)
rs = tr['results'] if st == 200 else []
check('Teaser tours: at most 2, one offer each, no stock', st == 200 and tr['teaser'] and 0 < len(rs) <= 2 and all(len(r['offers']) == 1 and r['offers'][0]['left'] is None
      and r['offers'][0]['sellerName'] is None and r['totalLeft'] == 0 for r in rs), (st, tr))
check('Teaser tours: one photo, short facts, no time slots', all(len(r['facts']) <= 3 and (r['tour'] is None or (len(r['tour']['images']) <= 1 and not r['tour']['times'])) for r in rs), rs)
st, opts = call('GET', '/public/search/options?category=Hotel')
check('Teaser options: places without stock counts', st == 200 and all(p['units'] == 0 and p['listings'] == 0 for p in opts['places']), opts and opts['places'][:2])

st, deals = call('GET', '/deals/public?market=IN&take=12')
check('home page: at most 3 deals', st == 200 and len(deals['deals']) <= 3, len(deals['deals']) if st == 200 else st)

# ---- Off ----
off = dict(teaser, categories=[{'category': c['category'], 'mode': 'Off' if c['category'] == 'Bus' else 'Teaser'} for c in s0['categories']])
call('PUT', '/admin/public-view', admin, off)
check('Off: public bus search needs a login', call('POST', '/public/search/buses', None, bus_q)[0] == 401)
check('Off: public bus options need a login', call('GET', '/public/search/options?category=Bus')[0] == 401)
st, db = call('GET', '/deals/public?market=IN&category=Bus')
check('Off: no bus deals on the home page', st == 200 and db['deals'] == [], db)
st, _ = call('POST', '/search/buses', buyer, bus_q)
check('Off: agents still search buses', st == 200, st)

# ---- back to Full ----
call('PUT', '/admin/public-view', admin, s0)
st, again = call('POST', '/public/search/buses', None, bus_q)
check('restored: full public bus search again', st == 200 and len(again['buses']) == len(full_bus['buses']) and not again.get('teaser'), st)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
