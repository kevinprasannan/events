"""Google Maps settings: no key = free fallbacks; keys saved encrypted (only the last 4 shown); per-feature switches; daily limit;
Super admin only. Uses a made-up key (Google refuses it, the site must cope). Run on fresh demo data."""
import json, sys, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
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
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
admin = login('admin@eventgaruda.com', 'Admin@1234'); agent = login('desert@eventgaruda.com')

s = call('GET', '/admin/google-maps', admin)[1]
check('no key yet: all features on by default, nothing used', not s['serverKeySet'] and s['placeSearch'] and s['maps'] and s['geocode'] and s['usedToday'] == 0, s)
check('no key: maps fall back to OpenStreetMap', call('GET', '/maps/config')[1] == {'google': False, 'browserKey': None})
check('no key: place search returns nothing extra', call('GET', '/places/google?q=Jumeirah')[1] == [])
st, e = call('GET', '/places/geocode?address=Burj%20Khalifa%20Dubai', agent)
check('no key: Find on map says to enter the position by hand', st == 400 and 'latitude' in e['message'], (st, e))
check('agencies can\'t read the Google settings', call('GET', '/admin/google-maps', agent)[0] == 403)

fake = 'AIzaSyFAKE' + 'x' * 29
st, e = call('PUT', '/admin/google-maps', admin, {'serverKey': 'not a key', 'browserKey': None, 'placeSearch': True, 'maps': True, 'geocode': True, 'dailyLimit': 1000})
check('a value that isn\'t a Google key is refused', st == 400, (st, e))
st, s = call('PUT', '/admin/google-maps', admin, {'serverKey': fake, 'browserKey': None, 'placeSearch': True, 'maps': True, 'geocode': True, 'dailyLimit': 3})
check('server key saved; only the last 4 characters come back', st == 200 and s['serverKeySet'] and s['serverKeyLast4'] == 'xxxx' and fake not in json.dumps(s), s)
cfg = call('GET', '/maps/config')[1]
check('maps on: the browser gets a key (the server key when no browser key is set)', cfg['google'] and cfg['browserKey'] == fake, cfg)
check('each map shown counts', call('GET', '/admin/google-maps', admin)[1]['usedToday'] == 1)
check('Google refusing the key: place search quietly returns nothing', call('GET', '/places/google?q=Palm%20Jumeirah')[1] == [])
t = call('POST', '/admin/google-maps/test', admin)[1]
check('"Test the key" reports Google\'s answer', t['ok'] is False and 'Google' in t['message'], t)
check('daily limit reached: maps fall back to OpenStreetMap', call('GET', '/maps/config')[1]['google'] is False and call('GET', '/admin/google-maps', admin)[1]['usedToday'] == 3)
call('PUT', '/admin/google-maps', admin, {'serverKey': None, 'browserKey': 'AIzaSyBROWSER' + 'y' * 26, 'placeSearch': True, 'maps': False, 'geocode': True, 'dailyLimit': 0})
s = call('GET', '/admin/google-maps', admin)[1]
check('browser key saved separately; server key kept', s['browserKeySet'] and s['browserKeyLast4'] == 'yyyy' and s['serverKeySet'])
check('maps switched off: OpenStreetMap', call('GET', '/maps/config')[1]['google'] is False)
call('PUT', '/admin/google-maps', admin, {'serverKey': None, 'browserKey': None, 'placeSearch': True, 'maps': True, 'geocode': True, 'dailyLimit': 0})
check('the browser gets the browser key, never the server key', call('GET', '/maps/config')[1]['browserKey'].endswith('yyyy'))
st, s = call('PUT', '/admin/google-maps', admin, {'serverKey': '', 'browserKey': '', 'placeSearch': True, 'maps': True, 'geocode': True, 'dailyLimit': 1000})
check('keys can be removed', st == 200 and not s['serverKeySet'] and not s['browserKeySet'], s)
check('road distances for transfers follow Admin → Transfers', s['distance'] is False)

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
