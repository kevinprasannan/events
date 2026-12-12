"""Sales pulse (owner, 26 Nov 2026: "yesterday highest sale, record or low, below average or moving average; today till 12 against the usual,
good or bad; all levels, seller wise, inventory view count"). A confirmed booking shows in the seller's, the buyer's and MP4's pulse today;
channel filter, drill-down by seller / listing, listing views, who may read what. Run on a normally started API with sample data.
Usage: python tests/api/pulsecheck.py
"""
import json, sys, time, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:200]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
today = dt.date.today()

st, a0 = call('GET', '/admin/sales-pulse?currency=INR', admin)
check('admin: platform pulse (India time, 24 hours, days, verdicts)', st == 200 and a0['scope'] == 'admin' and a0['zone'] == 'Asia/Kolkata' and len(a0['hours']) == 24 and a0['today']['label'], (st, a0 if st != 200 else a0['today']))
st, s0 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)
check('seller: own sales pulse with channels (marketplace, website & API, in-house)', st == 200 and s0['scope'] == 'sell' and set(s0['channels']) == {'all', 'market', 'site', 'inhouse'}, (st, s0 if st != 200 else s0['channels']))
st, b0 = call('GET', '/sales-pulse?side=buy&currency=INR', buyer)
check('buyer: own purchases pulse', st == 200 and b0['scope'] == 'buy' and b0['partyLabel'] == 'Supplier', (st, b0 if st != 200 else b0['partyLabel']))

# ---- a confirmed sale on credit ----
listing = next(i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['bookingMode'] == 'Online' and i['category'] in ('Activity', 'Sightseeing') and not i.get('useRateCalendar'))
it = call('GET', f"/marketplace/{listing['id']}", buyer)[1]   # also a listing view by another agent
day = max(listing['startDate'][:10], (today + dt.timedelta(days=5)).isoformat())
rate = None
if (it.get('package') or {}).get('slots'):
    pk = it['package']; rate = {'optionId': '', 'tour': {'slotId': pk['slots'][0]['id'], 'tickets': {t['id']: 1 for t in (pk.get('tickets') or [])[:1]} or None}}
st, bk = call('POST', '/bookings', buyer, {'inventoryId': listing['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False, 'rate': rate})
check('a confirmed booking', st == 200 and bk['status'] == 'Confirmed', (st, bk))
amt = bk['totalAmount'] if st == 200 else 0

s1 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)[1]
check("seller: today's sales went up by the booking", abs(s1['todayValue'] - s0['todayValue'] - amt) < 0.01 and s1['todayCount'] == s0['todayCount'] + 1, (s0['todayValue'], s1['todayValue'], amt))
check('seller: bookings made today went up too', s1['todayMade'] == s0['todayMade'] + 1)
check("seller: the listing is in 'By listing' with today's sale", any(r['key'] == str(listing['id']) and r['today'] >= amt for r in s1['byParty']), [r['key'] for r in s1['byParty']][:10])
mk = call('GET', '/sales-pulse?side=sell&currency=INR&channel=market', seller)[1]
ih = call('GET', '/sales-pulse?side=sell&currency=INR&channel=inhouse', seller)[1]
check('channel filter: a marketplace sale counts under Marketplace, not In-house', mk['channel'] == 'market' and mk['todayValue'] >= amt and abs(ih['todayValue'] - (s1['todayValue'] - mk['todayValue'] - call('GET', '/sales-pulse?side=sell&currency=INR&channel=site', seller)[1]['todayValue'])) < 0.01, (mk['todayValue'], ih['todayValue']))
one = call('GET', f"/sales-pulse?side=sell&currency=INR&id={listing['id']}", seller)[1]
check('seller: drill into one listing', one['filter'] == listing['title'] and one['todayValue'] >= amt, one.get('filter'))
b1 = call('GET', '/sales-pulse?side=buy&currency=INR', buyer)[1]
check("buyer: today's purchases went up by the booking", abs(b1['todayValue'] - b0['todayValue'] - amt) < 0.01, (b0['todayValue'], b1['todayValue']))
a1 = call('GET', '/admin/sales-pulse?currency=INR', admin)[1]
check("admin: today's platform sales went up by the booking", abs(a1['todayValue'] - a0['todayValue'] - amt) < 0.01, (a0['todayValue'], a1['todayValue'], amt))
me_s = call('GET', '/auth/me', seller)[1]['id']
check('admin: the seller is in "By seller"', any(r['key'] == str(me_s) for r in a1['byParty']))
d1 = call('GET', f'/admin/sales-pulse?currency=INR&id={me_s}', admin)[1]
check('admin: drill into one seller', d1['filter'] and 'Test Agency' in d1['filter'] and d1['todayValue'] >= amt, d1.get('filter'))
check('yesterday verdicts and averages are there', isinstance(a1['yesterday'], list) and len(a1['yesterday']) >= 1 and 'avg30' in a1 and 'ma7' in a1 and 'record' in a1)
h = [x for x in a1['hours'] if x['today'] is not None]
check('hour curve: today filled up to now, adds up to today\'s sales', h and abs(h[-1]['today'] - a1['todayValue']) < 0.01, h[-1] if h else None)

# ---- listing views (saved every 30 s) ----
time.sleep(35)
s2 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)[1]
lv = next((l for l in s2['listings'] if l['id'] == listing['id']), None)
check("seller: the listing's view by another agent is counted", lv and lv['viewsToday'] >= 1 and s2['viewsToday'] >= 1, lv)

# ---- requests & fulfilment: by booking mode, and product requests ----
def mode(r, period, m): return next(x for x in next(p for p in r['fulfilment'] if p['key'] == period)['modes'] if x['mode'] == m)
check('fulfilment: today / yesterday / 7 / 30 days, three booking modes + total', [p['key'] for p in s1['fulfilment']] == ['today', 'yesterday', '7d', '30d'] and {m['mode'] for m in s1['fulfilment'][0]['modes']} == {'Online', 'Offline', 'RequestOnly'})
on0 = mode(s0, 'today', listing['bookingMode']); on1 = mode(s1, 'today', listing['bookingMode'])
check('the instant booking: made, instant, confirmed +1 in its mode', on1['made'] == on0['made'] + 1 and on1['instant'] == on0['instant'] + 1 and on1['confirmed'] == on0['confirmed'] + 1, (on0, on1))
check('buyer side counts it too', mode(b1, 'today', listing['bookingMode'])['made'] == mode(b0, 'today', listing['bookingMode'])['made'] + 1)
off = next((i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['bookingMode'] in ('Offline', 'RequestOnly') and i['category'] in ('Activity', 'Sightseeing', 'Holidays', 'Visa') and not i.get('useRateCalendar')), None)
if off:
    unknown = login('globe@demo.m4t')
    f0 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)[1]
    it2 = call('GET', f"/marketplace/{off['id']}", unknown)[1]
    rate2 = None
    if (it2.get('package') or {}).get('slots'):
        pk = it2['package']; rate2 = {'optionId': '', 'tour': {'slotId': pk['slots'][0]['id'], 'tickets': {t['id']: 1 for t in (pk.get('tickets') or [])[:1]} or None}}
    d2 = max(off['startDate'][:10], (today + dt.timedelta(days=10)).isoformat())
    st, rq = call('POST', '/bookings', unknown, {'inventoryId': off['id'], 'quantity': max(1, (it2.get('package') or {}).get('minGroup') or 1), 'travelDate': d2, 'travellers': [{'name': 'Asha'}], 'customerName': 'Asha', 'customerPhone': '+91 90000 00002', 'notes': None, 'payDirect': False, 'rate': rate2})
    f1 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)[1]
    a, b = mode(f0, 'today', off['bookingMode']), mode(f1, 'today', off['bookingMode'])
    check(f"a {off['bookingMode']} request: made +1 and waiting +1", st == 200 and b['made'] == a['made'] + 1 and b['waiting'] == a['waiting'] + 1, (st, rq if st != 200 else None, a, b))
    if st == 200: call('POST', f"/bookings/{rq['id']}/reject", seller, {'reason': 'Test: no space'})
    f2 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)[1]
    c = mode(f2, 'today', off['bookingMode'])
    check('declined by the seller: waiting -1, rejected +1', st == 200 and c['waiting'] == b['waiting'] - 1 and c['rejected'] == b['rejected'] + 1, c)
pr = next(p for p in a1['fulfilment'] if p['key'] == '30d')['preq']
check('product requests (30 days, admin): raised, with offers, deals', pr['raised'] >= 1 and pr['offers'] >= 1 and 'dealPct' in pr, pr)
sp = next(p for p in s1['fulfilment'] if p['key'] == '30d')['preq']
check("seller: its product-request offers (sent, won, lost)", sp.get('offered') is not None and sp.get('won') is not None, sp)

# ---- sudden changes: peak / drop / gone quiet / sudden hour, settings and alerts ----
st, rules = call('GET', '/admin/sales-pulse/settings', admin)
check('admin reads the sudden-change rules (peak 2x, drop 50%)', st == 200 and rules['peakX'] == 2 and rules['dropX'] == 0.5, (st, rules))
check("an agency can't save the rules", call('PUT', '/admin/sales-pulse/settings', seller, rules)[0] == 403)
check('nonsense limits refused', call('PUT', '/admin/sales-pulse/settings', admin, {**rules, 'peakX': 0.5})[0] == 400)
call('PUT', '/admin/sales-pulse/settings', admin, {**rules, 'quietDays': 1, 'quietMinSales': 1, 'hourMinBookings': 1, 'hourX': 1.1, 'minDaily': {'INR': 0}})
a2 = call('GET', '/admin/sales-pulse?currency=INR', admin)[1]
kinds = {c['kind'] for c in a2['changes']}
check('sudden hour: the booking made this hour is flagged', 'burst' in kinds, a2['changes'][:5])
quiet_rows = [r for r in a2['byParty'] if r['count30'] >= 1 and r['yesterday'] == 0 and r['today'] == 0]
check('gone quiet: every seller with sales in 30 days but none since yesterday is flagged', all(r.get('change') == 'quiet' for r in quiet_rows) and (not quiet_rows or 'quiet' in kinds), [(r['name'], r.get('change')) for r in quiet_rows])
check('a seller row carries its label', any(r.get('change') for r in a2['byParty']))
s3 = call('GET', '/sales-pulse?side=sell&currency=INR', seller)[1]
# A sudden hour needs 3 days of history to compare with (sample data may have only yesterday's sales for this seller).
hist = sum(1 for d in s3['days'] if d['day'][:10] < today.isoformat())
check('seller: sudden hour on its own pulse once it has 3 days of history', any(c['kind'] == 'burst' for c in s3['changes']) if hist >= 4 else True, (hist, s3['changes'][:3]))
st, cn = call('POST', '/admin/sales-pulse/check-now', admin)
check('check and alert now: alerts sent', st == 200 and 'alert' in cn['message'], (st, cn))
nts = call('GET', '/notifications', admin)[1]
nts = nts.get('items', nts) if isinstance(nts, dict) else nts
check('admin got a Sales pulse alert in the bell', any(n.get('type') == 'pulse.change' for n in nts), [n.get('type') for n in nts][:8])
snt = call('GET', '/notifications', seller)[1]
snt = snt.get('items', snt) if isinstance(snt, dict) else snt
check('the agency gets its own Sales pulse alert when it has sudden changes', any(n.get('type') == 'pulse.change' and '/app/sales-pulse' in (n.get('link') or '') for n in snt) == bool(s3['changes']), ([n.get('type') for n in snt][:8], s3['changes'][:2]))
call('PUT', '/admin/sales-pulse/settings', admin, {**rules, 'minDaily': {'INR': 10**12}, 'quietMinSales': 1000, 'hourMinBookings': 1000})
ch = call('GET', '/admin/sales-pulse?currency=INR', admin)[1]['changes']
check('a high smallest-day amount and strict limits: no sudden changes', ch == [], ch[:3])
call('PUT', '/admin/sales-pulse/settings', admin, {**rules, 'labels': False, 'hourMinBookings': 1, 'hourX': 1.1, 'minDaily': {'INR': 0}})
check('labels switched off: none on the screen', call('GET', '/admin/sales-pulse?currency=INR', admin)[1]['changes'] == [])
call('PUT', '/admin/sales-pulse/settings', admin, rules)  # back as it was

# ---- weekly / monthly leaderboard (MP4 admin only) ----
for per in ('week', 'month'):
    # top=1000: other tests on the same database may have made bigger sales, so today's small one can fall out of the default top 20.
    st, lb = call('GET', f'/admin/sales-pulse/leaderboard?period={per}&currency=INR&top=1000', admin)
    ok = st == 200 and lb['key'] == per
    check(f'leaderboard {per}: the seller of today\'s sale is ranked', ok and any('Premium Plus API' in r['name'] for r in lb['sellers']), (st, lb if st != 200 else [r['name'] for r in lb['sellers']][:5]))
    if not ok: continue
    check(f'leaderboard {per}: the buying agency is ranked', any(r['name'].endswith('Basic') for r in lb['buyers']), [r['name'] for r in lb['buyers']][:5])
    check(f'leaderboard {per}: the listing is ranked with its seller', any(r['id'] == listing['id'] and r['sellerId'] for r in lb['listings']), [(r['id'], r['name']) for r in lb['listings']][:5])
    vals = [r['value'] for r in lb['sellers']]
    check(f'leaderboard {per}: ranked by value, 1..n, shares add up to 100% or less', vals == sorted(vals, reverse=True) and [r['rank'] for r in lb['sellers']] == list(range(1, len(vals) + 1))
          and sum(r['share'] for r in lb['sellers']) <= 100.5 and (len(vals) == 1000 or abs(sum(vals) - lb['total']) < 1), (vals[:5], lb['total']))
    check(f'leaderboard {per}: rank change = previous rank - rank (or new)', all((r['prevRank'] is None and r['move'] is None) or r['move'] == r['prevRank'] - r['rank'] for r in lb['sellers'] + lb['buyers'] + lb['listings']))
for per in ('lastweek', 'lastmonth'):
    st, lb = call('GET', f'/admin/sales-pulse/leaderboard?period={per}', admin)
    check(f'leaderboard {per}: a closed period before this one', st == 200 and lb['key'] == per and lb['prevTo'] < lb['from'] and lb['to'] < today.isoformat(), (st, lb if st != 200 else (lb['from'], lb['to'], lb['prevFrom'], lb['prevTo'])))
st, lb20 = call('GET', '/admin/sales-pulse/leaderboard?period=month&currency=INR', admin)
check('leaderboard: 20 rows per board by default', st == 200 and len(lb20['sellers']) <= 20 and len(lb20['listings']) <= 20, st)
check("agencies can't read the leaderboard", call('GET', '/admin/sales-pulse/leaderboard', seller)[0] == 403)

# ---- who may read what ----
check('a read-only staff login may read the pulse', call('GET', '/sales-pulse', login('neha@staff.m4t'))[0] == 200)
check("agencies can't read the platform pulse", call('GET', '/admin/sales-pulse', seller)[0] == 403)
check("admin can't use the agency pulse", call('GET', '/sales-pulse', admin)[0] == 403)
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
