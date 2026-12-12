"""Own website + partner API need Premium Plus or above (owner, 24 Nov 2026: "online / offline / request only is the seller's choice through
the marketplace, no restriction needed; beyond the marketplace like API or website white label need access Premium Plus"; chose Premium
Plus and up). Lower plans: no add-on purchase, no plan setting; an add-on already running is kept to its end date. Booking modes stay
open on every plan. Run on a normally started API with demo data: python tests/api/channelfloorcheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read()
            return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, p='Demo@1234'):
    return call('POST', '/auth/login', None, {'identifier': i, 'password': p})[1]['token']


admin = login('admin@marketplace4travel.com', 'Admin@1234')
basic = login('test.basic@test.m4t')          # Basic
basicplus = login('test.basicplus@test.m4t')  # Basic Plus
premium = login('test.premium@test.m4t')      # Premium
pplus = login('test.premiumplus@test.m4t')    # Premium Plus
wl = login('buyer@demo.m4t')                           # Basic with a portal add-on already running (demo)

for name, t in [('Basic', basic), ('Basic Plus', basicplus), ('Premium', premium)]:
    for kind in ('portal', 'api'):
        st, r = call('POST', f'/my-portal/addon/{kind}', t, {'payWith': 'Prepaid'})
        check(f'{name}: {kind} add-on refused (needs Premium Plus)', st == 400 and 'Premium Plus' in (r or {}).get('message', ''), (st, r))
st, r = call('POST', '/my-portal/addon/api', pplus, {'payWith': 'PayLater'})
check('Premium Plus may still buy the partner API add-on (not refused for the plan)', 'Premium Plus plan' not in json.dumps(r), (st, r))

st, mp = call('GET', '/my-portal', basic)
e = (mp or {}).get('entitlement', {})
check('Basic: no website, told it needs Premium Plus', st == 200 and e.get('portal') is False and e.get('addonAllowed') is False and e.get('minPlan') == 'Premium Plus', e)
st, mp = call('GET', '/my-portal', pplus)
e = (mp or {}).get('entitlement', {})
check('Premium Plus: website included by plan', st == 200 and e.get('portalByPlan') is True and e.get('addonAllowed') is True, e)
st, mp = call('GET', '/my-portal', wl)
e = (mp or {}).get('entitlement', {})
check('an add-on already paid keeps running to its end date (demo Wanderlust, Basic)', st == 200 and e.get('portal') is True and e.get('addonAllowed') is False, e)

# Admin can't switch the website / API on for plans below Premium Plus
st, s = call('GET', '/admin/channels/settings', admin)
call('PUT', '/admin/channels/settings', admin, {**s, 'portalPlans': {**s['portalPlans'], 'Basic': True, 'Premium': True}, 'apiPlans': {**s['apiPlans'], 'BasicPlus': True, 'PremiumPlus': True}})
st, s2 = call('GET', '/admin/channels/settings', admin)
check('admin: plans below Premium Plus stay off', not s2['portalPlans']['Basic'] and not s2['portalPlans']['Premium'] and not s2['apiPlans']['BasicPlus'], s2['portalPlans'] | s2['apiPlans'])
check('admin: Premium Plus can include the API', s2['apiPlans']['PremiumPlus'] is True, s2['apiPlans'])
call('PUT', '/admin/channels/settings', admin, s)  # put back

# Booking modes stay the seller's choice on every plan
st, inv = call('GET', '/inventory', basicplus)
mine = [i for i in (inv or []) if i.get('status') == 'Active']
check('Basic Plus seller has listings with a booking mode of their choice', st == 200 and all(i.get('bookingMode') for i in mine), (st, len(mine)))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
