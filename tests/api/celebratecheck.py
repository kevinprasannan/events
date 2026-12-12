"""Celebrations (owner, 27 Nov 2026: "any sales high some celebration .. new regional supplier / buyer .. if both means one celebration .. new supplier
ruling kingdom"; chose MP4 admin + agencies, record day + sudden peak + big booking + milestones, new region = first from a city / state / country).
Run on a normally started API with sample data (fresh database: the sample agencies are new, so new-region events exist): python tests/api/celebratecheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=120) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234'); tp = login('test.premiumplusapi@test.m4t')
st, s0 = call('GET', '/admin/celebrations', admin)
check('settings: on by default, amounts per currency', st == 200 and s0['settings']['enabled'] and s0['settings']['bigAmounts']['INR'] == 100000, s0.get('settings') if isinstance(s0, dict) else s0)
# The sample sales are mostly dated in the past and small: lower the big-booking amount so the recent sample bookings count.
call('PUT', '/admin/celebrations', admin, {**s0['settings'], 'bigAmounts': {'INR': 1000, 'AED': 50, 'USD': 20}})
st, a = call('GET', '/celebrations', admin)
ev = a['events'] if st == 200 else []
kinds = {e['kind'] for e in ev}
check('admin: new supplier from a new region (kingdom) with the region', any(e['kind'] == 'newSupplier' and e['region'] and e['region']['level'] in ('country', 'state', 'city') and e['agency'] for e in ev), ev[:3])
check('admin: a new country is named as one', any(e['region'] and e['region']['level'] == 'country' and 'new country' in e['text'] for e in ev), [e['text'] for e in ev][:5])
check('admin: big bookings (over the amount) are celebrated', 'big' in kinds and any('confirmed' in e['text'] for e in ev if e['kind'] == 'big'), kinds)
check('events have stable ids and kinds', all(e['id'] and e['kind'] in ('record', 'peak', 'big', 'milestone', 'newSupplier', 'newBuyer') for e in ev), ev[:2])
check('the most important first (new supplier before sales)', not ev or ev[0]['kind'] in ('newSupplier', 'newBuyer'), [e['kind'] for e in ev])
st, a2 = call('GET', '/celebrations', admin)
check('same answer again (cached, same ids)', [e['id'] for e in a2['events']] == [e['id'] for e in ev])

st, t = call('GET', '/celebrations', tp)
check('agency: its own big sales are celebrated', st == 200 and t['enabled'] and any(e['kind'] == 'big' for e in t['events']), t)
check('agency: never the platform new-supplier events', all(e['kind'] != 'newSupplier' for e in t['events']), [e['kind'] for e in t['events']])

# Switches: new region off for admins → no kingdom; agencies off → nothing for agencies
st, sv = call('PUT', '/admin/celebrations', admin, {**s0['settings'], 'bigAmounts': {'INR': 1000, 'AED': 50, 'USD': 20}, 'newRegion': False, 'forAgencies': False})
check('admin saves the settings', st == 200 and sv['newRegion'] is False, (st, sv))
st, a3 = call('GET', '/celebrations', admin)
check('new region off: no kingdom / gate (the cache follows the save at once)', all(e['kind'] not in ('newSupplier', 'newBuyer') for e in a3['events']), [e['kind'] for e in a3['events']])
st, t2 = call('GET', '/celebrations', tp)
check('agencies off: nothing for agencies', st == 200 and t2['events'] == [] and t2['enabled'] is False, t2)
st, bad = call('PUT', '/admin/celebrations', admin, {**s0['settings'], 'days': 30})
check('days 1-14', st == 400, (st, bad))
check('agencies cannot change the settings', call('PUT', '/admin/celebrations', tp, s0['settings'])[0] == 403)
call('PUT', '/admin/celebrations', admin, s0['settings'])
st, a4 = call('GET', '/celebrations', admin)
check('back on: the kingdom is back', any(e['kind'] == 'newSupplier' for e in a4['events']))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
