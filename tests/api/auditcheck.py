"""Audit log + alerts: every change with old/new values, who sees what (agent / buyer / admin roles / sub-agent), logins, alerts, messages. Run on fresh demo data."""
import json, sys, time, urllib.parse, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, raw=False):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=30) as res:
            body = res.read()
            if raw: return res.status, body, res.headers.get('Content-Type')
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, body, None
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def activity(t, **q): return call('GET', '/activity?' + urllib.parse.urlencode(q), t)[1]
def audit(t, **q): return call('GET', '/admin/audit?' + urllib.parse.urlencode(q), t)

admin = login('admin@marketplace4travel.com', 'Admin@1234'); sky = login('skyline@demo.m4t'); coastal = login('coastal@demo.m4t'); buyer = login('buyer@demo.m4t')

st, a0 = audit(admin, pageSize=200)
check('demo data is not in the log (only real activity)', st == 200 and not any(r['action'] in ('inventory.created', 'user.created', 'booking.created') for r in a0['items']) and all(r['action'].startswith('auth.') or r['category'] == 'Notification' or r['actorRole'] == 'System' for r in a0['items']), [(r['title'], r['actorRole']) for r in a0['items'][:5]])
check('logins logged with IP', any(r['action'] == 'auth.login' and r['ip'] for r in a0['items']), a0['items'][:2])

# ---- failed logins -> alert to the account and admins ----
for _ in range(5): call('POST', '/auth/login', b={'identifier': 'buyer@demo.m4t', 'password': 'wrong-password'})
mine = activity(buyer, category='Security')
check('failed logins logged as warnings', sum(1 for r in mine['items'] if r['action'] == 'auth.login_failed') == 5 and mine['items'][0]['severity'] in ('Warning', 'Critical'), [r['title'] for r in mine['items'][:3]])
st, notes = call('GET', '/notifications?take=100', buyer)
items = notes['items'] if isinstance(notes, dict) else notes
check('alert sent to the account: repeated failed logins', any('Repeated failed logins' in n['title'] for n in items), [n['title'] for n in items[:5]])
st, an = call('GET', '/notifications?take=100', admin)
items = an['items'] if isinstance(an, dict) else an
check('alert sent to admins', any('Repeated failed logins' in n['title'] for n in items), [n['title'] for n in items[:5]])

# ---- every change with old -> new values ----
st, inv = call('GET', '/inventory', sky)
goi = next(i for i in inv if i['title'].startswith('DEL → GOI'))
st, full = call('GET', f"/inventory/{goi['id']}", sky)
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels', 'purchaseCost')
body = {k: full[k] for k in KEYS}; body['selectedAgentIds'] = []
st, _ = call('PUT', f"/inventory/{goi['id']}", sky, {**body, 'netPrice': 3000})
rows = activity(sky, category='Change')['items']
ch = next((r for r in rows if r['entityType'] == 'Inventory' and any(c['field'] == 'NetPrice' for c in r['changes'])), None)
check('listing change logged with old → new price, by "You"', ch and any(c['field'] == 'NetPrice' and c['old'] == '4100' and c['new'] == '3000' for c in ch['changes']) and ch['actorName'] == 'You', ch)
st, notes = call('GET', '/notifications?take=100', sky)
items = notes['items'] if isinstance(notes, dict) else notes
check('alert: price set below purchase cost', any('below purchase cost' in n['title'].lower() for n in items), [n['title'] for n in items[:5]])

# ---- both sides of a booking, without the other side's private figures ----
st, cinv = call('GET', '/inventory', coastal)
ek = next(i for i in cinv if 'Coastal block' in i['title'])
st, bk = call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'travellers': [{'name': 'Asha'}], 'payDirect': True})
brow = next((r for r in activity(buyer, category='Booking')['items'] if r['entityType'] == 'Booking' and r['action'] == 'booking.created'), None)
srow = next((r for r in activity(coastal, category='Booking')['items'] if r['entityType'] == 'Booking' and r['action'] == 'booking.created'), None)
check('booking logged for buyer and seller', brow is not None and srow is not None)
check("buyer doesn't see the seller's own price or margin", brow and not any(c['field'] in ('UnitNet', 'UnitMarkup') for c in brow['changes']), brow and [c['field'] for c in brow['changes']])
check('seller sees their own price and margin', srow and any(c['field'] == 'UnitNet' for c in srow['changes']), srow and [c['field'] for c in srow['changes']])

# ---- handshake terms: alert reaches the buyer too ----
st, conns = call('GET', '/connections?role=buyers', sky)
lst = conns if isinstance(conns, list) else conns.get('items', [])
c1 = next((c for c in lst if c.get('buyer', {}).get('agencyName') == 'Wanderlust Travels'), None)
if c1:
    st, r = call('PUT', f"/connections/{c1['id']}/terms", sky, {'markupType': c1['markupType'], 'markupValue': c1['markupValue'], 'creditLimit': 600000})
    st, notes = call('GET', '/notifications?take=100', buyer)
    items = notes['items'] if isinstance(notes, dict) else notes
    check('credit limit change: alert to the buyer', st == 200 and any('Credit limit changed' in n['title'] for n in items), (st, [n['title'] for n in items[:5]]))
else:
    check('found the handshake to update', False, lst[:2])

# ---- messages sent are logged ----
time.sleep(2)
check('emails sent are recorded', any(r['action'] == 'email.sent' for r in activity(buyer, category='Notification', pageSize=200)['items']))

# ---- admin team roles ----
st, fin = call('POST', '/admin/team', admin, {'firstName': 'Fiona', 'lastName': 'Finance', 'email': 'finance@m4t.example', 'phone': '9888800001', 'password': 'Finance@123', 'role': 'Finance'})
st, ro = call('POST', '/admin/team', admin, {'firstName': 'Rita', 'lastName': 'Reader', 'email': 'readonly@m4t.example', 'phone': '9888800002', 'password': 'Reader@123', 'role': 'ReadOnly'})
check('Super admin adds team members', fin and ro and fin.get('roleName') == 'Finance', (fin, ro))
ft = login('finance@m4t.example', 'Finance@123'); rt = login('readonly@m4t.example', 'Reader@123')
st, fa = audit(ft, pageSize=200)
check('Finance sees only money and bookings', st == 200 and set(fa['categories']) == {'Booking', 'Money'} and all(r['category'] in ('Booking', 'Money') for r in fa['items']), fa['categories'] if st == 200 else fa)
check('Finance cannot open settings changes', audit(ft, category='Settings')[0] == 403)
st, s0 = call('GET', '/admin/flights/settings', ft)
check('Finance cannot change platform settings', call('PUT', '/admin/flights/settings', ft, s0)[0] == 403)
check('Finance can work on payouts (not blocked)', call('POST', '/admin/payments/999999/payout', ft, {'reference': 'x'})[0] != 403)
st, ra = audit(rt, pageSize=50)
check('Read-only sees every area', st == 200 and len(ra['categories']) == 6)
check('Read-only changes nothing', call('PUT', '/admin/flights/settings', rt, s0)[0] == 403 and call('POST', '/admin/team', rt, {})[0] == 403)
me = next(m for m in call('GET', '/admin/team', admin)[1] if m['isYou'])
check('the last Super admin cannot be demoted', call('PUT', f"/admin/team/{me['id']}", admin, {'role': 'ReadOnly', 'status': 'Active'})[0] == 400)
st, _ = call('PUT', '/admin/flights/settings', admin, s0)
st, sa = audit(admin, category='Settings')
check('settings change logged (Super admin)', st == 200 and any(r['entityType'] == 'SiteSetting' for r in sa['items']), [r['title'] for r in sa['items'][:3]])
st, team_rows = audit(admin, q='Account created')
check('team changes logged', st == 200 and any('Fiona' in (r['title'] + json.dumps(r['changes'])) or r['entityType'] == 'User' for r in team_rows['items']))

# ---- alert rules ----
st, ar = call('GET', '/admin/alerts', admin)
check('alert rules listed with defaults', st == 200 and len(ar['rules']) >= 15 and ar['retentionDays'] == 365, ar if st != 200 else len(ar['rules']))
rules = [{**r, 'enabled': False} if r['eventKey'] == 'security.new_ip' else r for r in ar['rules']]
st, ar2 = call('PUT', '/admin/alerts', admin, {'rules': rules, 'retentionDays': 180})
check('admin changes alert rules and retention', st == 200 and ar2['retentionDays'] == 180 and not next(r for r in ar2['rules'] if r['eventKey'] == 'security.new_ip')['enabled'], ar2 if st != 200 else None)
check('Finance cannot change alert rules', call('PUT', '/admin/alerts', ft, {'rules': rules, 'retentionDays': 365})[0] == 403)

# ---- export ----
st, csv, ctype = call('GET', '/admin/audit/export?category=Booking', admin, raw=True)
check('CSV export', st == 200 and 'text/csv' in (ctype or '') and b'booking.created' in csv)

# ---- portal sub-agent ----
st, sl = call('POST', '/sites/wanderlust/auth/login', b={'email': 'subagent@demo.m4t', 'password': 'Demo@1234'})
pt = sl['token']
st, mine = call('GET', '/sites/wanderlust/my/activity', pt)
check('sub-agent sees own login on the portal', st == 200 and any('logged in' in r['title'] for r in mine), mine)
check('portal owner sees the sub-agent login in their log', any(r['action'] == 'portal.login' for r in activity(buyer, category='Security')['items']))
check('agents cannot read the admin log', audit(buyer)[0] == 403)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
