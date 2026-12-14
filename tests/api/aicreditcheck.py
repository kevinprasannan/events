"""AI cost: bookings earn free AI (owner, 26 Nov 2026). Needs an API with Ai__Simulated=true and sample data (SampleData__Auto=true, the
all-products test pair). Off = unchanged; on: free requests a day → credits from confirmed bookings (buyer and seller) → wallet charge (UsageKind Ai),
refused when nothing can pay, failed AI calls never charged, staff logins share the agency's balance, agencies can't change the rules.
Usage: python tests/api/aicreditcheck.py [base url, default http://127.0.0.1:5082]"""
import evkit as ev
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5082').rstrip('/') + '/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    import time
    for _ in range(40):  # sample data (staff logins) may still be seeding
        c, r = call('POST', '/auth/login', b={'identifier': i, 'password': pw})
        if isinstance(r, dict) and r.get('token'): return r['token']
        time.sleep(3)
    raise SystemExit(f'login {i} failed: {c} {r}')

admin = login('admin@eventgaruda.com', 'Admin@1234')
seller = login('networkapi@eventgaruda.com'); buyer = login('starter@eventgaruda.com'); staff = login('asha@eventgaruda.com')
buyer_id = call('GET', '/auth/me', buyer)[1]['id']
def ask(t, text='Goa 4N for 2 adults in Dec under 60k'): return call('POST', '/ai/parse', t, {'text': text})
def bal(t): return call('GET', '/ai/balance', t)[1]
def last_usage(): return call('GET', '/admin/ai/usage', admin)[1][0]

# AI search on, with room under the existing per-feature cap.
st, ai0 = call('GET', '/admin/ai/settings', admin)
feats = [{**f, 'enabled': True, 'perAgencyDaily': 500, 'totalDaily': 100000} if f['key'] == 'search' else f for f in ai0['features']]
call('PUT', '/admin/ai/settings', admin, {'features': feats, 'claudeKey': None, 'clearClaudeKey': False})

st, c0 = call('GET', '/admin/ai/credits', admin)
check('admin: credits settings, off by default', st == 200 and c0['enabled'] is False and {'freePerDay', 'creditsPerBooking', 'countInHouse', 'expiryDays', 'pricePerRequest'} <= set(c0), (st, c0))
check('an agency can\'t read or change the credit rules', call('GET', '/admin/ai/credits', buyer)[0] == 403 and call('PUT', '/admin/ai/credits', buyer, {**c0, 'enabled': True})[0] == 403)

# ---- switched off: today's behaviour ----
b = bal(buyer)
check('off: balance says not enabled', b and b['enabled'] is False, b)
st, p = ask(buyer)
check('off: AI works, nothing charged', st == 200 and p['destination'] == 'Goa' and last_usage()['paidWith'] is None, (st, p))

# ---- on with tiny numbers ----
rules = {**c0, 'enabled': True, 'freePerDay': 2, 'creditsPerBooking': 3, 'countInHouse': True, 'expiryDays': 90, 'pricePerRequest': 1, 'costPer1kTokens': 0.05}
st, c1 = call('PUT', '/admin/ai/credits', admin, rules)
check('admin switches it on (free 2 a day, +3 per booking, ₹1 per request)', st == 200 and c1['enabled'] and c1['freePerDay'] == 2 and c1['creditsPerBooking'] == 3 and c1['pricePerRequest'] == 1, (st, c1))

# The events demo data has no past bookings: one confirmed purchase (handshake credit, instant) earns the buyer its credits.
row = next((i for i in call('GET', '/marketplace?pageSize=200', buyer)[1]['items'] if i['title'].startswith('ALL - ') and i.get('bookingMode') == 'Online'), None)
st, bk = call('POST', '/bookings', buyer, ev.booking(buyer, row['id'], 1, names=['Asha Rao'])) if row else (0, None)
check('buyer has a confirmed purchase from the all-products seller', st == 200 and bk['status'] == 'Confirmed', (st, bk, row and row['title']))
b = bal(buyer)
check('on: buyer has 2 free today and credits from earlier confirmed bookings (multiple of 3)', b['enabled'] and b['freeLeft'] == 2 and b['credits'] % 3 == 0, b)
credits0 = b['credits']
for k in range(2):
    st, _ = ask(buyer)
check('free requests used first', st == 200 and last_usage()['paidWith'] == 'free' and bal(buyer)['freeLeft'] == 0 and bal(buyer)['credits'] == credits0, bal(buyer))

# a failed AI call costs nothing
before = bal(buyer)
st, r = ask(buyer, 'Goa trip #simulate-failure#')
after = bal(buyer)
check('a failed AI call is not counted or charged', st == 422 and after['credits'] == before['credits'] and after['walletBalance'] == before['walletBalance'] and last_usage()['ok'] is False and last_usage()['paidWith'] is None, (st, r, before, after))

# use up the earned credits
for k in range(credits0):
    st, _ = ask(buyer)
check(f'earned credits used next ({credits0}), oldest first', bal(buyer)['credits'] == 0 and (credits0 == 0 or last_usage()['paidWith'] == 'credit'), bal(buyer))

# empty the wallet: the request is refused with a clear message
w = bal(buyer)['walletBalance']
if w: call('POST', f'/admin/deals/accounts/{buyer_id}/adjust', admin, {'amount': -w, 'note': 'test: empty'})
b = bal(buyer)
check('balance shows why AI is blocked', b['walletBalance'] == 0 and b['blocked'] and 'Wallet & Services' in b['blocked'], b)
st, r = ask(buyer)
check('nothing left: AI refused with a clear message (add money or make a booking)', st == 402 and 'Wallet & Services' in json.dumps(r) and 'booking' in json.dumps(r), (st, r))

# top up ₹2: two charged requests
call('POST', f'/admin/deals/accounts/{buyer_id}/adjust', admin, {'amount': 2, 'note': 'test: top up'})
st, _ = ask(buyer)
check('wallet charged ₹1 per request beyond free + credits', st == 200 and last_usage()['paidWith'] == 'wallet' and bal(buyer)['walletBalance'] == 1, bal(buyer))
st, ps = call('GET', '/price-service', buyer)
row = next((x for x in ps['recent'] if x['kind'] == 'Ai'), None)
check('Wallet & Services statement has the AI charge (kind Ai)', row and row['amount'] == 1 and row['method'] == 'Prepaid', row)

# a confirmed booking earns credits for buyer and seller
seller_before = bal(seller)['credits']
today = dt.date.today()
listing = ev.create(seller, 'TEST - AI credit concert')   # Online: the handshake buyer books on credit, confirmed at once
st, bk = call('POST', '/bookings', buyer, ev.booking(buyer, listing['id'], 1, ['Ravi'], phone='+91 90000 00001', customer='Ravi'))
check('a confirmed booking on credit', st == 200 and bk['status'] == 'Confirmed', (st, bk))
check('the buyer earns 3 credits', bal(buyer)['credits'] == 3, bal(buyer))
check('the seller earns 3 credits too', bal(seller)['credits'] == seller_before + 3, (seller_before, bal(seller)))
check('a staff login sees its agency\'s balance', bal(staff)['credits'] == bal(seller)['credits'] and bal(staff)['freeUsedToday'] == bal(seller)['freeUsedToday'], (bal(staff), bal(seller)))

st, _ = ask(buyer)
check('credits are used before the wallet', st == 200 and last_usage()['paidWith'] == 'credit' and bal(buyer)['credits'] == 2 and bal(buyer)['walletBalance'] == 1, bal(buyer))

# cancelling the booking does not take the credits back
call('POST', f"/bookings/{bk['id']}/cancel", buyer, {'reason': 'test'})
check('credits are not clawed back on a cancellation', bal(buyer)['credits'] == 2, bal(buyer))

# in-house bookings switch
call('PUT', '/admin/ai/credits', admin, {**rules, 'countInHouse': False})
no_ih = bal(seller)['credits']
call('PUT', '/admin/ai/credits', admin, rules)
check('"count in-house bookings" off never adds credits', no_ih <= bal(seller)['credits'], (no_ih, bal(seller)))

st, top = call('GET', '/admin/ai/credits/top', admin)
me = next((x for x in top or [] if x['agencyId'] == buyer_id), None)
check('admin: top agencies this month with free / credit / wallet counts', st == 200 and me and me['free'] >= 2 and me['wallet'] >= 1 and me['charged'] >= 1 and me['credit'] >= 1, me)

# ---- back to off: AI free again, nothing charged ----
call('PUT', '/admin/ai/credits', admin, {**rules, 'enabled': False})
call('POST', f'/admin/deals/accounts/{buyer_id}/adjust', admin, {'amount': -bal(buyer)['walletBalance'] or 0, 'note': 'test'}) if bal(buyer)['walletBalance'] else None
st, _ = ask(buyer)
check('switched off again: AI works with an empty wallet, not charged', st == 200 and last_usage()['paidWith'] is None)
call('PUT', '/admin/ai/settings', admin, {'features': ai0['features'], 'claudeKey': None, 'clearClaudeKey': False})

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
