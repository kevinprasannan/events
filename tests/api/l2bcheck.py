"""Look-to-book limits (admin per plan, agency for its portal / partners, public per IP) and prepaid balances for portal sub-agents.
Run on fresh demo data: python tests/api/l2bcheck.py
"""
import evkit as ev
import json, sys, time, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, h=None, raw=False):
    hd = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **(h or {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); d = json.loads(body) if body else None
            return (res.status, d, res.headers) if raw else (res.status, d)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: d = json.loads(body) if body else None
        except Exception: d = body.decode()[:300]
        return (e.code, d, e.headers) if raw else (e.code, d)


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('buyer@eventgaruda.com')          # Wanderlust: Basic plan, owns the /p/wanderlust portal
sky = login('skyline@eventgaruda.com')
st, lg = call('POST', '/sites/wanderlust/auth/login', None, {'email': 'subagent@eventgaruda.com', 'password': 'Demo@1234'})
sub = lg['token']
D = (dt.date.today() + dt.timedelta(days=20)).isoformat()
hotel = {}   # event search (POST /search/events) takes no filters

# ---------- Admin settings ----------
st, s = call('GET', '/admin/look-to-book/settings', admin)
check('demo: look-to-book on with plan limits', st == 200 and s['enabled'] and 'Basic' in s['plans'], s)
plans = dict(s['plans'])
plans['Basic'] = {**plans['Basic'], 'dailyLooks': 5, 'freeLooks': 3, 'maxRatio': 2, 'action': 'BlockUntilBooking', 'channelDailyLooks': 50, 'channelFreeLooks': 20, 'channelMaxRatio': 10}
st, r = call('PUT', '/admin/look-to-book/settings', admin, {**s, 'plans': {**plans, 'Basic': {**plans['Basic'], 'dailyLooks': -1}}})
check('negative limit refused', st == 400, r)
st, s2 = call('PUT', '/admin/look-to-book/settings', admin, {**s, 'plans': plans, 'publicDailyLooksPerIp': 3})
check('admin saves plan limits', st == 200 and s2['plans']['Basic']['dailyLooks'] == 5, s2)
st, r = call('GET', '/admin/look-to-book/settings', buyer)
check('agents cannot read admin settings', st == 403, st)

# ---------- Agent: free looks, then ratio, then daily cap ----------
res = [call('POST', '/search/events', buyer, hotel)[0] for _ in range(4)]
check('agent: 3 free searches, 4th blocked (no booking yet)', res == [200, 200, 200, 429], res)
st, r = call('POST', '/search/events', buyer, hotel)
check('block message asks for a booking', st == 429 and 'booking' in r['message'].lower(), r)
st, item = call('GET', '/marketplace?pageSize=60', buyer)
check('listing views count too (blocked)', st == 429, st)
# The booking body is read with Skyline's own login (the buyer's looks are blocked): the comedy night, on the buyer's handshake credit.
ek = next(i for i in call('GET', '/inventory', sky)[1] if i['title'].startswith(ev.COMEDY))
st, bk = call('POST', '/bookings', buyer, ev.booking(sky, ek['id'], 1, ['Ravi'], phone='9000000001', customer='Ravi'))
check('agent books', st == 200, (st, bk))
time.sleep(16)  # booking counts refresh every 15 s
res = [call('POST', '/search/events', buyer, hotel)[0] for _ in range(3)]
check('after a booking: 2 more searches (3 + 2×1 = 5), then the daily cap', res == [200, 200, 429], res)
st, r = call('POST', '/search/events', buyer, hotel)
check('daily cap message says tomorrow', st == 429 and 'tomorrow' in r['message'].lower(), r)

# Warn only
plans['Basic']['action'] = 'Warn'
call('PUT', '/admin/look-to-book/settings', admin, {**s2, 'plans': plans})
time.sleep(31)  # settings cache
st, r, h = call('POST', '/search/events', buyer, hotel, raw=True)
check('warn-only: search works, warning header sent', st == 200 and h.get('X-Look-Warning'), (st, dict(h)))

# Admin report + reset
st, rep = call('GET', '/admin/look-to-book', admin)
row = next((x for x in rep['rows'] if x['kind'] == 'Agent' and x['name'] == 'Wanderlust Tickets'), None)
check('admin report shows the agency with searches and bookings', row and row['looks'] >= 5 and row['books'] >= 1 and row['status'] in ('Over (warned)', 'Blocked'), row)
st, r = call('POST', '/admin/look-to-book/reset', admin, {'kind': 'Agent', 'key': row['key']})
st, rep = call('GET', '/admin/look-to-book', admin)
row2 = next((x for x in rep['rows'] if x['kind'] == 'Agent' and x['name'] == 'Wanderlust Tickets'), None)
check('admin clears today\'s count', row2 is None or row2['looks'] == 0, row2)

# Switch to agency is not limited
plans['Basic']['action'] = 'BlockDay'; plans['Basic']['dailyLooks'] = 1
call('PUT', '/admin/look-to-book/settings', admin, {**s2, 'plans': plans})
time.sleep(31)
st, page = call('GET', '/admin/users?q=wanderlust', admin)
st, sw = call('POST', f"/admin/switch/{page['items'][0]['id']}", admin)
res = [call('POST', '/search/events', sw['token'], hotel)[0] for _ in range(3)]
check('switched-in admin is not limited', res == [200, 200, 200], res)

# ---------- Agency limits for its portal (within the admin cap) ----------
st, r = call('PUT', '/my-portal/look-limits', buyer, {'subAgentDailyLooks': 100, 'subAgentMaxRatio': None, 'visitorDailyLooks': None})
check('agency limit above its plan cap (50) refused', st == 400 and '50' in r['message'], r)
st, r = call('PUT', '/my-portal/look-limits', buyer, {'subAgentDailyLooks': 3, 'subAgentMaxRatio': None, 'visitorDailyLooks': 2})
check('agency sets sub-agent 3/day, visitor 2/day', st == 200, r)
res = [call('GET', '/sites/wanderlust/catalog', sub)[0] for _ in range(4)]
check('sub-agent: 3 searches then blocked', res == [200, 200, 200, 429], res)
st, r = call('GET', '/sites/wanderlust/catalog', sub)
check('sub-agent block names the agency', st == 429 and 'contact' in r['message'].lower(), r)
st, cust = call('GET', '/my-portal/customers', buyer)
c = next(x for x in cust if x['email'] == 'subagent@eventgaruda.com')
st, r = call('PUT', f"/my-portal/customers/{c['id']}", buyer, {'status': 'Active', 'creditLimit': c['creditLimit'], 'markupType': None, 'markupValue': None, 'balanceMode': 'Credit', 'dailyLooks': 5, 'maxRatio': None})
check('agency raises one sub-agent to 5/day', st == 200, r)
res = [call('GET', '/sites/wanderlust/catalog', sub)[0] for _ in range(3)]
check('that sub-agent: 2 more, then blocked', res == [200, 200, 429], res)
res = [call('GET', '/sites/wanderlust/catalog')[0] for _ in range(3)]
check('website visitor (not logged in): 2 then blocked', res == [200, 200, 429], res)

# Partner
st, partners = call('GET', '/my-api-partners', sky)
plist = partners if isinstance(partners, list) else partners.get('partners', partners.get('items', []))
p0 = plist[0]
st, r = call('PUT', f"/my-api-partners/{p0['id']}", sky, {'name': p0['name'], 'contactEmail': p0['contactEmail'], 'markupType': p0['markupType'], 'markupValue': p0['markupValue'],
                                                           'canBook': p0['canBook'], 'creditLimit': p0['creditLimit'], 'isActive': True, 'dailyLooks': 2, 'maxRatio': None})
check('agency sets partner 2 calls/day', st == 200, r)
K = {'X-Api-Key': 'm4tp_demo_skyline_partner_key_0001'}
res = [call('GET', '/v2/partner/catalog', None, None, K)[0] for _ in range(3)]
check('partner: 2 calls then blocked', res == [200, 200, 429], res)

# Agency's own view
st, mine = call('GET', '/my-portal/look-to-book', buyer)
kinds = {x['kind'] for x in mine['rows']}
check('agency sees its sub-agents and visitors', st == 200 and {'SubAgent', 'Visitor'} <= kinds and mine['channel']['looks'] >= 7, (kinds, mine.get('channel')))

# Public per IP
res = [call('POST', '/public/search/events', None, hotel)[0] for _ in range(4)]
check('public visitor: 3 searches per IP then blocked', res == [200, 200, 200, 429], res)

# ---------- Prepaid balance ----------
call('PUT', '/admin/look-to-book/settings', admin, {**s2, 'enabled': False})  # out of the way for the order flow
time.sleep(31)
st, r = call('PUT', f"/my-portal/customers/{c['id']}", buyer, {'status': 'Active', 'creditLimit': 0, 'markupType': None, 'markupValue': None, 'balanceMode': 'Prepaid', 'dailyLooks': None, 'maxRatio': None})
check('agency switches sub-agent to prepaid', st == 200, r)
st, r = call('POST', f"/my-portal/customers/{c['id']}/balance", buyer, {'amount': 5000, 'reference': 'UTR-77', 'note': None})
check('agency tops up 5,000', st == 200 and r['balance'] == 5000 and r['statement'][0]['kind'] == 'TopUp', r)
st, cat = call('GET', '/sites/wanderlust/catalog', sub)
dxb = next(i for i in cat if i['title'].startswith(ev.COMEDY))   # Skyline's comedy night on Wanderlust's website
st, big = call('POST', '/sites/wanderlust/orders', sub, {**ev.quote_body(sky, dxb['id'], 10), 'customerName': 'Big', 'customerPhone': '9000000000'})
check('order above the balance refused', st == 400 and 'balance' in big['message'].lower(), big)
st, o = call('POST', '/sites/wanderlust/orders', sub, {**ev.quote_body(sky, dxb['id'], 1), 'customerName': 'Arjun K', 'customerPhone': '9000000000'})
check('prepaid order placed and marked paid', st == 200 and o['payment'] == 'Prepaid' and o['paid'], (st, o))
st, bal = call('GET', '/sites/wanderlust/my/balance', sub)
check('balance reduced by the order, statement shows it', abs(bal['balance'] - (5000 - o['totalAmount'])) < 0.01 and bal['statement'][0]['kind'] == 'Order', bal)
# Supplier cancels the booking behind it: the balance comes back
st, orders = call('GET', '/my-portal/orders', buyer)
ow = next(x for x in orders if x['reference'] == o['reference'])
st, sales = call('GET', '/bookings?scope=sales', sky)
sb = next(x for x in sales if x['reference'] == ow['bookingReference'])
st, r = call('POST', f"/bookings/{sb['id']}/cancel", sky, {'note': 'Flight cancelled'})
check('supplier cancels', st == 200, (st, r))
st, bal = call('GET', '/sites/wanderlust/my/balance', sub)
check('cancelled prepaid order refunded to the balance', abs(bal['balance'] - 5000) < 0.01 and bal['statement'][0]['kind'] == 'Refund', bal)
st, r = call('POST', f"/my-portal/customers/{c['id']}/balance", buyer, {'amount': -6000, 'reference': None, 'note': None})
check('balance can\'t go below zero', st == 400, r)
st, r = call('POST', f"/my-portal/customers/{c['id']}/balance", sky, {'amount': 100, 'reference': None, 'note': None})
check('another agency cannot top up this sub-agent', st in (400, 404), (st, r))

print('\nFAILURES:', fails or 'none')
sys.exit(1 if fails else 0)
