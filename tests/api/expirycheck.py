"""Listing expiry + stop sale before travel (owner, 27 Nov 2026): the seller's cut-off per listing and the admin default per product refuse
bookings too close to travel, date-wise listings drop closed dates, alerts N days before the last sale time (once each), then Expired = off sale,
extending the dates puts it back on sale. On events: the listing's dates are its shows' dates.
Run on a normally started API with sample data (Development; listing expiry left on):
python tests/api/expirycheck.py [base, default http://127.0.0.1:5082]
"""
import datetime as dt, json, sys, urllib.request as u, urllib.error
import evkit as ev
sys.stdout.reconfigure(encoding='utf-8')
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5082') + '/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=120) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:500]}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def D(d): return d.isoformat()
def notes(t): return call('GET', '/notifications?take=100', t)[1]['items']


seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
today = dt.date.today()
# ---- 0. settings ----
st, v = call('GET', '/admin/listing-expiry', admin)
check('admin settings: on, alerts 7 and 1 by default, no product cut-off', st == 200 and v['settings']['enabled'] and (v['settings']['alertDays'] or [7, 1]) == [7, 1]
      and not any((v['settings']['cutoffHours'] or {}).values()), (st, v and v.get('settings')))
orig = v['settings']

agents = [a['id'] for a in call('GET', '/inventory/selectable-agents', seller)[1]]


def make(title, attrs, show_days):
    inv = ev.create(seller, title, event=ev.event_info(days=show_days), attributes=attrs, visibility='SelectedAgents', selectedAgentIds=agents)
    return inv, None


def book(i, day):
    return call('POST', '/bookings', buyer, ev.booking(buyer, i, 1, names=['Pax One'], day=D(day), customer='Pax One', phone='+91 90000 00001'))


# ---- 1. the seller's own cut-off: 72 hours ----
inv, body = make('TEST - Expiry check 72h', {'stopSaleHours': '72'}, [1, 2, 3, 4, 5])
L = inv['id']
check('listing keeps the seller cut-off 72', str((inv.get('attributes') or {}).get('stopSaleHours')) == '72', inv.get('attributes'))
st, ss = call('GET', f'/listing-expiry/listing/{L}', buyer)
check('booking window: 72 h from the listing, first open date 3–4 days ahead', st == 200 and ss['hours'] == 72 and ss['source'] == 'listing'
      and ss['firstOpenDate'][:10] in (D(today + dt.timedelta(days=3)), D(today + dt.timedelta(days=4))), ss)
st, r = book(L, today + dt.timedelta(days=2))
check('booking 2 days ahead is refused (sales closed)', st == 400 and 'closed' in json.dumps(r) and '3 days' in json.dumps(r), (st, r))
st, r = book(L, today + dt.timedelta(days=5))
check('booking 5 days ahead is accepted', st == 200, (st, r))

inv2, _ = make('TEST - Expiry check bad value', {'stopSaleHours': 'abc'}, [1, 40])
check('a non-number cut-off is dropped (product default)', 'stopSaleHours' not in (inv2.get('attributes') or {}), inv2.get('attributes'))

# ---- 2. admin default per product ----
st, r = call('PUT', '/admin/listing-expiry', admin, {**orig, 'cutoffHours': {'Event': 24}})
check('admin sets Event 24 h', st == 200 and r['settings']['cutoffHours'].get('Event') == 24, (st, r))
st, ss = call('GET', f"/listing-expiry/listing/{inv2['id']}", buyer)
check('listing without its own cut-off uses the product default 24 h', ss['hours'] == 24 and ss['source'] == 'product', ss)
st, r = book(inv2['id'], today + dt.timedelta(days=1))
check('booking for tomorrow refused by the product default', st == 400 and 'closed' in json.dumps(r), (st, r))
st, d = call('GET', '/listing-expiry/defaults', seller)
check('form defaults show Event 24 and seller may set', d['cutoffs']['Event'] == 24 and d['sellerMaySet'], d)
call('PUT', '/admin/listing-expiry', admin, orig)

# (events have no rate calendar: each show date is checked at booking, as in 1.)

# ---- 4. alerts, then expiry ----
st, r = call('POST', '/admin/listing-expiry/run', admin)
n = [x for x in notes(seller) if 'Expiry check 72h' in (x.get('title') or '') and 'Stops selling' in x['title']]
check('seller alerted: "Stops selling in … day(s)"', len(n) == 1, [x['title'] for x in notes(seller)[:10]])
call('POST', '/admin/listing-expiry/run', admin)
n2 = [x for x in notes(seller) if 'Expiry check 72h' in (x.get('title') or '') and 'Stops selling' in x['title']]
check('the same alert is not sent twice', len(n2) == 1, len(n2))
st, todo = call('GET', '/todo', seller)
check('seller to-do: "Extend the dates or let it expire"', st == 200 and any(i['key'] == f'expiry:{L}' for i in todo['items']), [i['key'] for i in todo.get('items', [])][:20])

later = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=3)).strftime('%Y-%m-%dT%H:%M:%SZ')
call('POST', f'/admin/listing-expiry/run?at={later}', admin)
inv = call('GET', f'/inventory/{L}', seller)[1]
check('after the last sale time: Expired', inv['status'] == 'Expired', inv['status'])
check('seller told "Listing expired"', any(x['title'] == 'Listing expired: TEST - Expiry check 72h' for x in notes(seller)), [x['title'] for x in notes(seller)[:8]])
st, _ = call('GET', f'/marketplace/{L}', buyer)
check('expired listing is off the marketplace', st in (403, 404), st)
st, v = call('GET', '/admin/listing-expiry', admin)
check('admin page lists it under expired', any(x['id'] == L for x in v['expired']), [x['id'] for x in v['expired']][:10])

# ---- 5. extend the dates = back on sale ----
evb = dict(inv['event']); evb['shows'] = list(evb['shows']) + [{'id': '', 'start': D(today + dt.timedelta(days=30)) + 'T19:00'}]
eb = ev.listing_body(inv['title'], event=evb, attributes=inv['attributes'], visibility='SelectedAgents', selectedAgentIds=agents)
st, r = call('PUT', f'/inventory/{L}', seller, eb)
inv = call('GET', f'/inventory/{L}', seller)[1]
check('dates extended: Active again', st == 200 and inv['status'] == 'Active', (st, inv['status'], r if st != 200 else ''))
st, _ = call('GET', f'/marketplace/{L}', buyer)
check('back on the marketplace', st == 200, st)

for i in (inv2['id'], L):
    call('DELETE', f'/inventory/{i}', seller)
print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
