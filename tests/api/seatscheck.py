"""The Seats window (add / reduce / block / release) on an event: events sell from their venue plan, so the window says so and
refuses changes; another agency can't open it. (Stock per show comes from the sections; see eventcheck.py.)
Run on a normally started API with sample data: python tests/api/seatscheck.py
"""
import evkit as ev
import json, sys, datetime as dt, urllib.request as u, urllib.error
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
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
seller = login('networkapi@eventgaruda.com'); other = login('skyline@eventgaruda.com')
def seats(i, t=seller, **b): return call('POST', f'/inventory/{i}/seats', t, b)
def view(i, t=seller): return call('GET', f'/inventory/{i}/seats', t)
E = ev.create(seller, 'TEST - Seats window concert')
st, v = view(E['id'])
check('event: not here, told to use the venue plan (section designer)', st == 200 and not v['supported'] and 'venue plan' in (v['notSupported'] or ''), (st, v))
check('... and changes refused', seats(E['id'], action='add', quantity=1)[0] == 400)
check("another agency can't open it", view(E['id'], other)[0] in (403, 404))
call('PATCH', f"/inventory/{E['id']}/status", seller, {'status': 'Paused'})
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
