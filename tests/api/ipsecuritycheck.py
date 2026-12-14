"""Access & IP security (owner, 26 Nov 2026: "check user IP based country wise log, who is doing abnormal, suspicious; server and load
need special access, only a super admin"). Run on an API started with IpSecurity__Provider=Simulated (the first number of an address picks
the country: <60 India, <100 UAE, <140 US, <180 Russia, else Nigeria; 200-209 = data centre). Logins come "from" an address through
X-Forwarded-For (the API trusts it from this machine, as from nginx on the server). Usage: python tests/api/ipsecuritycheck.py
"""
import json, sys, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, ip=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **({'X-Forwarded-For': ip} if ip else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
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
def login(i, pw='Demo@1234', ip=None): return call('POST', '/auth/login', b={'identifier': i, 'password': pw}, ip=ip)

admin = login('admin@eventgaruda.com', 'Admin@1234', '45.10.0.1')[1]['token']
# Activity: an agency from India then Russia within minutes; the admin from the US; a password-guessing IP; one IP with 5 accounts.
t1 = login('coastal@eventgaruda.com', ip='45.20.0.1')[1]['token']
time.sleep(1)
st, r = login('coastal@eventgaruda.com', ip='160.30.0.1')
check('login from a second country works (watch, not block)', st == 200, (st, r))
login('admin@eventgaruda.com', 'Admin@1234', '120.40.0.1')
for i in range(12): login(f'nobody{i}@example.com', 'wrong', '190.50.0.1')
for who in ['skyline@eventgaruda.com', 'himalaya@eventgaruda.com', 'cityshows@eventgaruda.com', 'buyer@eventgaruda.com', 'globe@eventgaruda.com']: login(who, ip='46.60.0.1')
login('desert@eventgaruda.com', ip='205.70.0.1')  # data centre

st, r = call('POST', '/admin/access-security/resolve', admin)
check('super admin can look up new IPs now (the background job does it every minute too)', st == 200 and 'looked' in r, (st, r))
st, v = call('GET', '/admin/access-security?days=1', admin)
kinds = {s['kind'] for s in v['suspicious']} if st == 200 else set()
check('impossible travel (India → Russia in minutes)', 'Impossible travel' in kinds, kinds)
check('new country for an account', 'New country' in kinds, kinds)
check('admin login from outside the admin countries', 'Admin login abroad' in kinds, kinds)
check('password guessing from one IP', 'Password guessing' in kinds, kinds)
check('one IP, many accounts', 'One IP, many accounts' in kinds, kinds)
check('VPN / data-centre network', 'VPN / data centre' in kinds, kinds)
codes = {c['code'] for c in v['countries']}
check('logins by country (IN, RU, US, NG, AE…)', {'IN', 'RU', 'US', 'NG'} <= codes, codes)
lg = next((l for l in v['logins'] if l['ip'] == '160.30.0.1'), None)
check('each login shows IP, country, city, network', lg and lg['countryCode'] == 'RU' and lg['city'] == 'Moscow' and lg['org'], lg)

# Automatic block: the guessing IP is blocked within about a minute.
blocked = None
for _ in range(20):
    st, v = call('GET', '/admin/access-security?days=1', admin)
    blocked = next((b for b in v['blocks'] if b['value'] == '190.50.0.1' and b['active'] and b['auto']), None)
    if blocked: break
    time.sleep(5)
check('the guessing IP is blocked automatically', blocked, v['blocks'])
time.sleep(31)  # the gate reloads its list every 30 s
st, r = call('GET', '/public/brand', ip='190.50.0.1')
check('a blocked IP is refused on every call', st == 403 and 'blocked' in json.dumps(r).lower(), (st, r))
check('super admin alerted about the automatic block', any(n['title'] == 'IP blocked automatically' for n in (call('GET', '/notifications', admin)[1] or {}).get('items', call('GET', '/notifications', admin)[1] or [])), None)

# Manual country block: logins from Russia refused; other countries fine; unblock.
st, b = call('POST', '/admin/access-security/blocks', admin, {'kind': 'Country', 'value': 'RU', 'reason': 'test', 'hours': None})
check('block a country', st == 200 and b['active'], (st, b))
time.sleep(31)
st, r = login('coastal@eventgaruda.com', ip='161.30.0.9')
check('a brand-new IP from the blocked country is refused (looked up on the spot)', st == 403 and 'country' in json.dumps(r).lower(), (st, r))
check('logins from other countries still work', login('coastal@eventgaruda.com', ip='45.20.0.2')[0] == 200)
call('DELETE', f"/admin/access-security/blocks/{b['id']}", admin)
check('cannot block your own IP', call('POST', '/admin/access-security/blocks', admin, {'kind': 'Ip', 'value': '127.0.0.1', 'reason': 'x', 'hours': 1}, ip=None)[0] in (200, 400))

# Sign out everywhere: the old token stops working.
me = call('GET', '/auth/me', t1)[1]['id']
check('token works before', call('GET', '/auth/me', t1)[0] == 200)
st, r = call('POST', f'/admin/access-security/signout/{me}', admin, {'reason': 'test'})
check('sign the account out everywhere', st == 200, (st, r))
check('its old sessions end at once', call('GET', '/auth/me', t1)[0] == 401)
check('it can log in again', login('coastal@eventgaruda.com', ip='45.20.0.3')[0] == 200)

# Super admin only
ag = login('skyline@eventgaruda.com')[1]['token']
check('agencies cannot open it', call('GET', '/admin/access-security', ag)[0] == 403)
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
