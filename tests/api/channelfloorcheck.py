"""EventGaruda (12 Dec 2026): the own website comes with every paid plan (Basic Plus and up); the partner API still needs Premium Plus or above.
Earlier rule (MP4): own website + partner API need Premium Plus or above (owner, 24 Nov 2026: "online / offline / request only is the seller's choice through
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

# Website: every paid plan (EventGaruda, 12 Dec 2026); partner API: Premium Plus and up
st, r = call('POST', '/my-portal/addon/portal', basic, {'payWith': 'Prepaid'})
check('Basic (free): website add-on refused (needs a paid plan)', st == 400 and 'paid plan' in (r or {}).get('message', ''), (st, r))
for name, t in [('Basic', basic), ('Basic Plus', basicplus), ('Premium', premium)]:
    st, r = call('POST', '/my-portal/addon/api', t, {'payWith': 'Prepaid'})
    check(f'{name}: API add-on refused (needs Network = Premium Plus)', st == 400 and 'Network plan' in (r or {}).get('message', ''), (st, r))
st, r = call('POST', '/my-portal/addon/api', pplus, {'payWith': 'PayLater'})
check('Premium Plus may still buy the partner API add-on (not refused for the plan)', 'Network plan' not in json.dumps(r), (st, r))

st, mp = call('GET', '/my-portal', basic)
e = (mp or {}).get('entitlement', {})
check('Basic: no website, told it needs a paid plan (Pro = Basic Plus)', st == 200 and e.get('portal') is False and e.get('addonAllowed') is False and e.get('minPlan') == 'Pro', e)
for name, t in [('Basic Plus', basicplus), ('Premium', premium), ('Premium Plus', pplus)]:
    st, mp = call('GET', '/my-portal', t)
    e = (mp or {}).get('entitlement', {})
    check(f'{name}: website included by plan', st == 200 and e.get('portalByPlan') is True and e.get('addonAllowed') is True, e)
st, mp = call('GET', '/my-portal', basicplus)
e = (mp or {}).get('entitlement', {})
check('Basic Plus: partner API not allowed (needs Premium Plus)', e.get('apiAddonAllowed') is False and e.get('apiMinPlan') == 'Network', e)

# Admin can't switch the website on for the free plan, nor the API below Premium Plus
st, s = call('GET', '/admin/channels/settings', admin)
call('PUT', '/admin/channels/settings', admin, {**s, 'portalPlans': {**s['portalPlans'], 'Basic': True}, 'apiPlans': {**s['apiPlans'], 'BasicPlus': True, 'Premium': True, 'PremiumPlus': True}})
st, s2 = call('GET', '/admin/channels/settings', admin)
check('admin: the free plan gets no website, plans below Premium Plus no API', not s2['portalPlans']['Basic'] and not s2['apiPlans']['BasicPlus'] and not s2['apiPlans']['Premium'], s2['portalPlans'] | s2['apiPlans'])
check('admin: Premium Plus can include the API', s2['apiPlans']['PremiumPlus'] is True, s2['apiPlans'])
call('PUT', '/admin/channels/settings', admin, s)  # put back

# Booking modes stay the seller's choice on every plan
st, inv = call('GET', '/inventory', basicplus)
mine = [i for i in (inv or []) if i.get('status') == 'Active']
check('Basic Plus seller has listings with a booking mode of their choice', st == 200 and all(i.get('bookingMode') for i in mine), (st, len(mine)))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
