"""Security fixes (Nov 2026 review): sessions end on suspend / password change, OTP limits and same answers, login lockout,
plan gating on reactivation, Support can't change plans, switch-to-agency limits, no double payment, CSV formula escape,
link and colour validation, security headers. Run on fresh demo data with simulated payments: python tests/api/securitycheck.py
"""
import json, sys, time, urllib.request as u, urllib.error
from concurrent.futures import ThreadPoolExecutor
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, raw=False):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p if p.startswith('/') else p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read()
            if raw: return res.status, res.headers, body
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, e.headers, body
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'):
    st, d = call('POST', '/auth/login', b={'identifier': i, 'password': pw})
    return d['token'] if st == 200 else None


admin = login('admin@eventgaruda.com', 'Admin@1234')

# ---------- Sessions end when the account changes ----------
glob = login('globe@eventgaruda.com')
st, _ = call('GET', '/dashboard', glob)
check('token works before', st == 200, st)
st, page = call('GET', '/admin/users?q=globe', admin); gid = page['items'][0]['id']
call('PUT', f'/admin/users/{gid}', admin, {'status': 'Suspended', 'reason': 'Security check'})
st, _ = call('GET', '/dashboard', glob)
check('suspended agent: existing session refused at once', st == 401, st)
call('PUT', f'/admin/users/{gid}', admin, {'status': 'Active'})
glob = login('globe@eventgaruda.com')
other = login('globe@eventgaruda.com')
st, r = call('PUT', '/account/password', glob, {'currentPassword': 'Demo@1234', 'newPassword': 'NewPass@5678'})
check('password change returns a fresh sign-in', st == 200 and r.get('token'), r)
st, _ = call('GET', '/dashboard', other)
check('password change: other sessions end', st == 401, st)
st, _ = call('GET', '/dashboard', r['token'])
check('password change: this browser stays signed in', st == 200, st)
call('PUT', '/account/password', r['token'], {'currentPassword': 'NewPass@5678', 'newPassword': 'Demo@1234'})

# ---------- Plan gating ----------
st, page = call('GET', '/admin/users?q=citytours', admin); cid = page['items'][0]['id']
city = login('cityshows@eventgaruda.com')
st, inv = call('GET', '/inventory', city)
paused = next((i for i in inv if i['status'] == 'Active'), None)
st, r = call('POST', f'/admin/users/{cid}/plan', admin, {'plan': 'Basic', 'note': 'security test'})
st, r = call('PATCH', f"/inventory/{paused['id']}/status", city, {'status': 'Active'}) if paused else (0, None)
check('Basic agent cannot switch a plan-paused listing back on', st == 403, (st, r))
call('POST', f'/admin/users/{cid}/plan', admin, {'plan': 'BasicPlus', 'validUntil': '2030-01-01', 'note': 'restore'})

# ---------- Support admin can't change plans ----------
st, sm = call('POST', '/admin/team', admin, {'firstName': 'Sam', 'lastName': 'Support', 'email': 'support.sec@eventgaruda.com', 'phone': '9555500001', 'password': 'Support@1234', 'role': 'Support'})
sup = login('support.sec@eventgaruda.com', 'Support@1234')
st, r = call('POST', f'/admin/users/{cid}/plan', sup, {'plan': 'PremiumPlusApi', 'validUntil': '2030-01-01', 'note': 'free upgrade'})
check('Support admin: plan change refused', st == 403, (st, r))
st, r = call('PUT', f'/admin/users/{cid}', sup, {'plan': 'PremiumPlusApi'})
check('Support admin: plan via agent update refused', st == 403, (st, r))
st, r = call('PUT', f'/admin/users/{cid}', sup, {'status': 'Active'})
check('Support admin: can still approve / suspend', st == 200, (st, r))
call('PUT', f"/admin/team/{sm['id']}", admin, {'role': 'Support', 'status': 'Suspended'})
st, _ = call('GET', '/admin/users', sup)
check('disabled admin: session refused at once', st == 401, st)

# ---------- Connection request can't read other listings ----------
buyer = login('buyer@eventgaruda.com')
st, sky = call('GET', '/inventory', login('skyline@eventgaruda.com'))
st, deserts = call('GET', '/admin/users?q=desert', admin); desert_id = deserts['items'][0]['id']
st, r = call('POST', '/connections/request', buyer, {'sellerId': desert_id, 'inventoryId': sky[0]['id'], 'message': 'hi'})
st, mine = call('GET', '/connections', buyer)
rows = mine if isinstance(mine, list) else mine.get('items', [])
txt = json.dumps(rows)
check('connection request: another seller\'s listing title not leaked', sky[0]['title'] not in txt, sky[0]['title'])

# ---------- Switch to agency limits ----------
st, sw = call('POST', f'/admin/switch/{cid}', admin)
as_city = sw['token']
st, prof = call('GET', '/auth/me', as_city)
me = prof if st == 200 else {}
st, r = call('POST', '/account/api-key', as_city)
check('switched admin: cannot create the agency\'s API key', st == 403, (st, r))
st, r = call('POST', '/my-api-partners', as_city, {'name': 'x', 'email': None, 'markupType': 'Percent', 'markupValue': 0, 'creditLimit': 0})
check('switched admin: cannot create partner API keys', st == 403, (st, r))

# ---------- No double payment ----------
coastal = login('coastal@eventgaruda.com')
st, c = call('POST', '/payments/wallet-checkout', coastal, {'amount': 500})
st0, w0 = call('GET', '/price-service', coastal)
bal0 = (w0.get('account') or w0).get('walletBalance', 0) if st0 == 200 else None
body = {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_race', 'signature': 'simulated-success'}
with ThreadPoolExecutor(6) as ex:
    res = list(ex.map(lambda _: call('POST', '/payments/verify', coastal, body), range(6)))
st1, w1 = call('GET', '/price-service', coastal)
bal1 = (w1.get('account') or w1).get('walletBalance', 0) if st1 == 200 else None
check('6 parallel verifies of one payment: credited once', bal0 is not None and abs(bal1 - bal0 - 500) < 0.01, (bal0, bal1, [r[0] for r in res]))

# ---------- Input validation ----------
st, bks = call('GET', '/bookings?scope=sales', coastal)
pend = next((x for x in bks if x['status'] in ('Pending', 'Confirmed')), None)
if pend:
    st, r = call('PUT', f"/bookings/{pend['id']}/fulfilment", coastal, {'supplierReference': None, 'ticketDetails': None, 'attachmentUrl': 'javascript:alert(1)'})
    check('e-ticket link: javascript: refused', st == 400, (st, r))
st, p = call('GET', '/my-portal', buyer)
portal = p.get('portal') or p
if portal and portal.get('slug'):
    body = {k: portal.get(k) for k in ('slug', 'subdomain', 'customDomain', 'brandName', 'tagline', 'about', 'logoUrl', 'primaryColor', 'accentColor', 'contactEmail', 'contactPhone',
                                       'b2BEnabled', 'b2BAutoApprove', 'b2BMarkupType', 'b2BMarkup', 'b2CEnabled', 'b2CMarkupType', 'b2CMarkup', 'b2COnlinePayment',
                                       'includeOwnInventory', 'includeSupplierContent', 'isActive')}
    st, r = call('PUT', '/my-portal', buyer, {**body, 'primaryColor': 'url(https://tracker.example/x.png)'})
    check('portal colour must be #RRGGBB', st == 400, (st, r))

# ---------- CSV export escapes formulas ----------
st, page = call('GET', '/admin/users?q=wanderlust', admin)
call('PUT', '/account/profile', buyer, {**{k: v for k, v in json.loads(json.dumps(call('GET', '/auth/me', buyer)[1])).items() if k in ('title', 'lastName', 'agencyName', 'phone', 'city', 'country', 'address', 'gstNumber', 'about')}, 'firstName': '=HYPERLINK("https://evil")'})
st, h, csv = call('GET', '/admin/audit/export?q=HYPERLINK', admin, raw=True)
text = csv.decode('utf-8', 'replace')
check('audit CSV: formula cells start with a quote', st == 200 and '"=HYPERLINK' not in text, text[:300])

# ---------- Headers ----------
st, h, _ = call('GET', '/plans', raw=True)
check('security headers on API answers', h.get('X-Content-Type-Options') == 'nosniff' and h.get('X-Frame-Options') == 'SAMEORIGIN' and h.get('Referrer-Policy'), dict(h))

# Login-limited checks last (the 20/min per-IP login limit would otherwise block the logins above).
time.sleep(61)
# ---------- OTP ----------
st1, a = call('POST', '/auth/otp/send', b={'identifier': 'nobody-here@example.com', 'purpose': 'Login'})
st2, b = call('POST', '/auth/otp/send', b={'identifier': 'himalaya@eventgaruda.com', 'purpose': 'Login'})
check('OTP send: same answer for unknown and real accounts', st1 == st2 == 200 and a['message'] == b['message'], (a, b))
codes = [b.get('code') or b.get('devCode')]
for _ in range(3):
    st, x = call('POST', '/auth/otp/send', b={'identifier': 'himalaya@eventgaruda.com', 'purpose': 'Login'})
    codes.append(x.get('code') or x.get('devCode'))
check('OTP: at most 3 codes per account per 15 minutes (4th not sent)', all(codes[:3]) and codes[3] is None and x['message'] == a['message'], codes)

# ---------- Password lockout ----------
for _ in range(10):
    call('POST', '/auth/login', b={'identifier': 'liberty@eventgaruda.com', 'password': 'wrong-password'})
st, r = call('POST', '/auth/login', b={'identifier': 'liberty@eventgaruda.com', 'password': 'Demo@1234'})
check('10 wrong passwords: account waits (even the right password)', st == 429, (st, r))

print('\nFAILURES:', fails or 'none')
sys.exit(1 if fails else 0)
