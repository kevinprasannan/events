"""Guided tours (24 Nov 2026): progress per person (owner, each staff login, admin), a finished tour stays finished, the "Getting started"
checklist ticks itself, hide / show again, admin switches and numbers. Run on a normally started API with fresh demo data:
python tests/api/guidecheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, json.loads(body) if body else None
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin, globe, coastal = login('admin@eventgaruda.com', 'Admin@1234'), login('globe@eventgaruda.com'), login('coastal@eventgaruda.com')
owner, staff, readonly = login('networkapi@eventgaruda.com'), login('asha@eventgaruda.com'), login('neha@eventgaruda.com')

st, s = call('GET', '/tours', globe)
keys = [i['key'] for i in (s or {}).get('checklist') or []]
check('a buyer gets the tours on (no auto start by default: only on click), no progress yet, and the getting started list', st == 200 and s['enabled'] and not s['autoStart'] and s['progress'] == {} and keys[:4] == ['tour', 'profile', 'search', 'book'], s)
check('...a Basic buyer has no "add a listing" step', 'listing' not in keys and 'handshake' not in keys, keys)
c = {i['key']: i for i in call('GET', '/tours', coastal)[1]['checklist']}
check('a Premium Plus seller: listing and handshake steps, ticked from what it has', c['listing']['done'] and c['handshake']['done'] and c['book']['done'] is not None, c)

# Progress
check('closing early = skipped', call('POST', '/tours/welcome-buyer', globe, {'status': 'skipped'})[0] == 204 and call('GET', '/tours', globe)[1]['progress'].get('welcome-buyer') == 'skipped')
call('POST', '/tours/welcome-buyer', globe, {'status': 'done'})
call('POST', '/tours/welcome-buyer', globe, {'status': 'skipped'})
s = call('GET', '/tours', globe)[1]
check('finished stays finished when played again and closed early', s['progress'].get('welcome-buyer') == 'done', s['progress'])
check('...and "Take the welcome tour" is ticked', next(i for i in s['checklist'] if i['key'] == 'tour')['done'])
check('an unknown tour name is refused', call('POST', '/tours/bad%20id!', globe, {'status': 'done'})[0] == 400)
check('an unknown status is refused', call('POST', '/tours/page-crm', globe, {'status': 'maybe'})[0] == 400)

# Per person: each staff login gets its own welcome tour (a read-only login may record it too)
call('POST', '/tours/welcome-seller', owner, {'status': 'done'})
check('a staff login has its own progress (not the owner\'s)', call('GET', '/tours', staff)[1]['progress'] == {})
check('a read-only staff login can record a tour', call('POST', '/tours/welcome-seller', readonly, {'status': 'done'})[0] == 204 and call('GET', '/tours', readonly)[1]['progress'].get('welcome-seller') == 'done')
check('...the owner\'s progress is still there', call('GET', '/tours', owner)[1]['progress'].get('welcome-seller') == 'done')

# Hide the list, then show everything again
call('POST', '/tours/checklist/dismiss', globe)
check('hide the getting started list', call('GET', '/tours', globe)[1]['checklistDismissed'])
st, r = call('POST', '/tours/reset', globe)
s = call('GET', '/tours', globe)[1]
check('"Show the tours again" forgets the progress and brings the list back', st == 200 and s['progress'] == {} and not s['checklistDismissed'], s)

# Admin
call('POST', '/tours/welcome-buyer', globe, {'status': 'done'})
call('POST', '/tours/welcome-admin', admin, {'status': 'done'})
st, a = call('GET', '/admin/tours', admin)
stats = {t['tourId']: t for t in (a or {}).get('tours', [])}
check('admin sees who took which tour', st == 200 and stats.get('welcome-seller', {}).get('done', 0) >= 2 and stats.get('welcome-admin', {}).get('done') == 1 and a['agencies'] > 5, a)
check('admin has no getting started list', call('GET', '/tours', admin)[1]['checklist'] is None)
check('agents cannot open the admin numbers', call('GET', '/admin/tours', globe)[0] == 403)
check('agents cannot change the switches', call('PUT', '/admin/tours', globe, {'enabled': False, 'autoStart': False, 'checklist': False})[0] == 403)
call('PUT', '/admin/tours', admin, {'enabled': True, 'autoStart': False, 'checklist': False})
s = call('GET', '/tours', globe)[1]
check('admin switches: no auto start, no list', not s['autoStart'] and s['checklist'] is None and s['enabled'], s)
call('PUT', '/admin/tours', admin, {'enabled': False, 'autoStart': True, 'checklist': True})
check('tours off for everyone', not call('GET', '/tours', globe)[1]['enabled'])
call('PUT', '/admin/tours', admin, {'enabled': True, 'autoStart': False, 'checklist': True})

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
