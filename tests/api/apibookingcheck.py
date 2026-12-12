"""API booking for both keys + callbacks (26 Nov 2026).
The agency's own key (v1, /api/v1/distribution) and partner keys (v2, /api/v2/partner) share the same booking calls, shapes and errors;
callbacks (webhooks) on booking status changes with HMAC signatures, retries, a test ping and the delivery log.
Run on a normally started API (Development, sample data on, e.g. SampleData__Auto=true). Takes ~2.5 minutes (one automatic retry
after 1 minute and the 120-per-minute rate limit). Base address: env M4T_BASE (default http://localhost:5082/api)."""
import hashlib, hmac, json, os, secrets, threading, time, urllib.request as u, urllib.error
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer

B = os.environ.get('M4T_BASE', 'http://127.0.0.1:5082/api')
fails = []
def call(m, p, t=None, b=None, headers=None, raw=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **(headers or {})}
    data = raw.encode() if raw is not None else (json.dumps(b).encode() if b is not None else None)
    r = u.Request(B + p, method=m, data=data, headers=h)
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        call.last_headers = dict(e.headers)
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:600]}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    st, r = call('POST', '/auth/login', b={'identifier': i, 'password': pw})
    return r['token']

# ---------- a tiny callback receiver ----------
received = []
fail_first = {'booking.created': 1}
class Hook(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode()
        ev = self.headers.get('X-M4T-Event')
        received.append({'h': {k.lower(): v for k, v in self.headers.items()}, 'body': body, 'event': ev, 'path': self.path})
        if fail_first.get(ev, 0) > 0 and self.path.startswith('/own'):
            fail_first[ev] -= 1
            self.send_response(500); self.end_headers(); self.wfile.write(b'try later'); return
        self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self, *a): pass
srv = HTTPServer(('127.0.0.1', 0), Hook)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
def wait_for(pred, secs=20):
    end = time.time() + secs
    while time.time() < end:
        r = [x for x in received if pred(x)]
        if r: return r
        time.sleep(0.5)
    return []
def signed_ok(x, secret):
    expect = 'sha256=' + hmac.new(secret.encode(), (x['h']['x-m4t-timestamp'] + '.' + x['body']).encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expect, x['h'].get('x-m4t-signature', ''))

# ---------- the agency's own key (v1) ----------
own = login('test.premiumplusapi@test.m4t')
for _ in range(60):
    st, page = call('GET', '/my-api', own)
    if st == 200 and any(l['category'] == 'Mice' for l in page['listings']): break
    time.sleep(2)
check('API & partners page data', st == 200 and page['canUseOwnKey'] and 'booking.confirmed' in page['events'], page if st != 200 else '')
st, k = call('POST', '/account/api-key', own)
check('generate own key (m4t_)', st == 200 and k['apiKey'].startswith('m4t_'), k)
K1 = {'X-Api-Key': k['apiKey']}
L = page['listings']
def pick(cat, pred=lambda l: True):
    return next((l for l in L if l['category'] == cat and l['status'] == 'Active' and pred(l)), None)
simple = next((l for l in L if l['category'] in ('Holidays', 'Hotel', 'Airline') and l['status'] == 'Active' and l['available'] > 2), None)
mice, bus, ins = pick('Mice'), pick('Bus'), pick('Insurance')
for l in [simple, mice, bus, ins]:
    if l: check(f"include listing {l['id']} in own API", call('PUT', f"/my-api/listings/{l['id']}", own, {'included': True})[0] == 200)
st, cat1 = call('GET', '/v1/distribution/catalog', None, None, K1)
ids1 = [i['id'] for i in cat1['items']] if st == 200 else []
check('v1 catalog = own API-distribution listings', st == 200 and simple['id'] in ids1 and cat1['supplier'], cat1)
item = next(i for i in cat1['items'] if i['id'] == simple['id'])
check('v1 price = own net price', abs(item['price'] - simple['price']) < 0.02 or item['useRateCalendar'], (item['price'], simple['price']))
st, one = call('GET', f"/v1/distribution/catalog/{simple['id']}", None, None, K1)
check('v1 catalog item', st == 200 and one['id'] == simple['id'])
st, rates = call('GET', f"/v1/distribution/catalog/{simple['id']}/rates", None, None, K1)
check('v1 rates (availability)', st == 200 and isinstance(rates, list), rates)
day = (rates[0]['date'][:10] if rates else (one['startDate'] or '')[:10]) or None
if one['startDate'] and day and day < date.today().isoformat(): day = date.today().isoformat()
qbody = {'inventoryId': simple['id'], 'quantity': 1, **({'travelDate': day} if day and (one['useRateCalendar'] or one['startDate']) else {})}
if one['category'] == 'Hotel': qbody['nights'] = 1
st, q1 = call('POST', '/v1/distribution/quote', None, {**qbody, 'rate': {}}, K1)
check('rate without optionId works on a simple product', st == 200 and q1['total'] > 0, (st, q1, qbody))
st, q0 = call('POST', '/v1/distribution/quote', None, {**qbody, 'quantity': 0}, K1)
check('quantity 0 -> 400 {message}', st == 400 and 'at least 1' in q0['message'], q0)
st, qp = call('POST', '/v1/distribution/quote', None, {**qbody, 'travelDate': '2020-01-01'}, K1)
check('past date quote -> 400', st == 400 and 'past' in qp['message'].lower(), qp)
if mice:
    st, mq = call('POST', '/v1/distribution/quote', None, {'inventoryId': mice['id'], 'quantity': 1}, K1)
    check('MICE below minimum group -> 400 on quote', st == 400 and 'at least' in mq['message'], (st, mq))
if bus:
    st, bs = call('GET', f"/v1/distribution/catalog/{bus['id']}/bus-seats", None, None, K1)
    check('bus-seats without date -> 400', st == 400 and 'date' in bs['message'], (st, bs))
    st, bs2 = call('GET', f"/v1/distribution/catalog/{simple['id']}/bus-seats?date={date.today()}", None, None, K1)
    check('bus-seats on a non-bus -> 400', st == 400 and 'bus' in bs2['message'], (st, bs2))
if ins:
    st, iq = call('POST', '/v1/distribution/quote', None, {'inventoryId': ins['id'], 'quantity': 2}, K1)
    check('insurance without per-traveller details -> 400', st == 400 and 'rate.insurance' in iq['message'], (st, iq))
st, me = call('POST', '/v1/distribution/quote', None, None, K1, raw='{"inventoryId":"abc","quantity":1}')
check('model error -> {message}', st == 400 and isinstance(me, dict) and 'message' in me and 'title' not in me, me)
st, me2 = call('POST', '/v1/distribution/bookings', None, {'inventoryId': simple['id'], 'quantity': 1}, K1)
check('missing customerName -> {message}', st == 400 and 'message' in me2, me2)

# callback for the own key
st, cb = call('PUT', '/my-api/callback', own, {'url': f'http://127.0.0.1:{port}/own', 'enabled': True})
secret1 = cb.get('secret') if st == 200 else None
check('own callback saved, secret shown once', st == 200 and secret1 and secret1.startswith('whsec_'), cb)
st, g = call('GET', '/my-api', own)
st2, g2 = call('GET', '/my-api/callback', own)
check('secret never returned by GET', secret1 not in json.dumps(g) and secret1 not in json.dumps(g2) and g2['secretHint'] == secret1[:10], g2)
st, bad = call('PUT', '/my-api/callback', own, {'url': 'ftp://example.com/x', 'enabled': True})
check('bad callback url refused', st == 400, bad)
st, t = call('POST', '/my-api/callback/test', own)
check('test button: ping delivered', st == 200 and t['ok'] and t['status'] == 200, t)
pings = wait_for(lambda x: x['event'] == 'ping')
check('ping signed with the secret', pings and signed_ok(pings[0], secret1) and json.loads(pings[0]['body'])['type'] == 'ping', pings[:1])

st, b1 = call('POST', '/v1/distribution/bookings', None, {**qbody, 'customerName': 'Own Key Traveller', 'customerPhone': '+919800000001',
    'travellers': [{'name': 'Own Key Traveller', 'age': 30, 'gender': 'Female'}], 'externalReference': 'OWN-1'}, K1)
check('v1 booking (own stock, in-house)', st == 200 and b1['reference'].startswith('API') and b1['channel'] == 'Api' and b1['payment'] == 'Offline', (st, b1))
ref1 = b1.get('reference')
st, lst = call('GET', '/v1/distribution/bookings', None, None, K1)
check('v1 my bookings', st == 200 and any(x['reference'] == ref1 for x in lst), lst)
st, g1 = call('GET', f'/v1/distribution/bookings/{ref1}', None, None, K1)
check('v1 booking by reference', st == 200 and g1['externalReference'] == 'OWN-1', g1)
st, orders = call('GET', '/my-portal/orders', own)
o1 = next((o for o in orders if o['reference'] == ref1), None)
check('own-key order in the agency\'s website & API orders', o1 and o1['customerLabel'] == 'Your API key', o1)
conf = wait_for(lambda x: x['event'] == 'booking.confirmed' and ref1 in x['body'])
check('callback booking.confirmed received, signed', conf and signed_ok(conf[0], secret1) and json.loads(conf[0]['body'])['data']['reference'] == ref1, conf[:1])
ev = json.loads(conf[0]['body']) if conf else {}
check('payload shape', ev.get('apiVersion') == 'v1' and ev.get('id', '').startswith('evt_') and ev.get('createdAt', '').endswith('Z')
      and set(ev['data'].keys()) >= set(g1.keys()) and conf[0]['h'].get('x-m4t-delivery') == ev['id'], ev)
st, c1 = call('POST', f'/v1/distribution/bookings/{ref1}/cancel', None, {'reason': 'Test'}, K1)
check('v1 cancel confirmed -> cancellation requested', st == 200 and c1['status'] == 'CancellationRequested', c1)
check('callback booking.cancellation_requested', wait_for(lambda x: x['event'] == 'booking.cancellation_requested' and ref1 in x['body']))
call('POST', f"/my-portal/orders/{o1['id']}/cancel", own, {'reason': 'Approved'})
check('callback booking.cancelled', wait_for(lambda x: x['event'] == 'booking.cancelled' and ref1 in x['body']))
st, log = call('GET', '/my-api/deliveries', own)
created = next((d for d in log if d['eventType'] == 'booking.created' and d['reference'] == ref1), None)
check('delivery log lists them; first booking.created answered 500 -> retrying', created and created['state'] == 'Retrying' and created['lastStatus'] == 500 and created['nextAttemptAt'], created)

# ---------- partner key (v2), same flow ----------
sky = login('skyline@demo.m4t')
st, parts = call('GET', '/my-api-partners', sky)
pid = parts['partners'][-1]['id'] if parts['partners'] else None
K2 = {'X-Api-Key': 'm4tp_demo_skyline_partner_key_0001'}
st, cb2 = call('PUT', f'/my-api/callback?partnerId={pid}', sky, {'url': f'http://127.0.0.1:{port}/partner', 'enabled': True, 'events': ['booking.created', 'booking.confirmed', 'booking.cancellation_requested']})
secret2 = cb2.get('secret') if st == 200 else None
check('partner callback saved (chosen events)', st == 200 and secret2 and len(cb2['callback']['events']) == 3, cb2)
st, pc = call('GET', '/v2/partner/catalog', None, None, K2)
it = next(i for i in pc['items'] if i['title'].startswith('DEL → GOI'))
check('same item shape v1 / v2', set(it.keys()) == set(item.keys()), set(it.keys()) ^ set(item.keys()))
st, q2 = call('POST', '/v2/partner/quote', None, {'inventoryId': it['id'], 'quantity': 1}, K2)
check('same quote shape', st == 200 and set(q2.keys()) == set(q1.keys()), (st, q2))
st, q20 = call('POST', '/v2/partner/quote', None, {'inventoryId': it['id'], 'quantity': 0}, K2)
check('v2 quantity 0 -> 400', st == 400, q20)
st, b2 = call('POST', '/v2/partner/bookings', None, {'inventoryId': it['id'], 'quantity': 1, 'customerName': 'Partner Traveller', 'externalReference': 'P-1'}, K2)
check('v2 booking', st == 200 and set(b2.keys()) == set(b1.keys()), (st, b2))
ref2 = b2.get('reference')
got = wait_for(lambda x: x['path'].startswith('/partner') and x['event'] == 'booking.confirmed' and ref2 in x['body'])
check('partner callback booking.confirmed, signed with the partner secret, apiVersion v2',
      got and signed_ok(got[0], secret2) and json.loads(got[0]['body'])['apiVersion'] == 'v2', got[:1])
st, _ = call('POST', f'/v2/partner/bookings/{ref2}/cancel', None, {}, K2)
check('partner cancellation_requested callback', wait_for(lambda x: x['path'].startswith('/partner') and x['event'] == 'booking.cancellation_requested' and ref2 in x['body']))
st, l1 = call('GET', '/v1/distribution/bookings', None, None, K1)
check('v1 key does not see partner bookings', not any(x['reference'] == ref2 for x in l1))
st, _ = call('GET', f'/v2/partner/bookings/{ref1}', None, None, K2)
check('v2 key does not see own-key bookings', st == 404)

# ---------- automatic retry (1 minute) ----------
ok = wait_for(lambda x: x['event'] == 'booking.created' and ref1 in x['body'] and x['path'].startswith('/own'), 1) and False
deadline = time.time() + 90
while time.time() < deadline:
    st, log = call('GET', '/my-api/deliveries?own=true', own)
    d = next((d for d in log if d['eventType'] == 'booking.created' and d['reference'] == ref1), None)
    if d and d['state'] == 'Delivered': ok = True; break
    time.sleep(5)
check('500 once -> retried after a minute and delivered (attempts 2)', ok and d['attempts'] == 2, d)
tries = [x for x in received if x['event'] == 'booking.created' and ref1 in x['body']]
check('retry keeps the same event id', len(tries) >= 2 and tries[0]['h']['x-m4t-delivery'] == tries[-1]['h']['x-m4t-delivery'], [t['h'].get('x-m4t-delivery') for t in tries])
st, rs = call('POST', f"/my-api/deliveries/{next(x['id'] for x in log if x['eventType'] == 'ping')}/resend", own)
check('resend from the log', st == 200 and rs['state'] == 'Delivered', rs)

# ---------- rate limit ----------
codes = []; hdr = None; body429 = None
for _ in range(300):  # fixed 1-minute window: a run can straddle a reset, so keep going until a 429
    st, r = call('GET', '/v1/distribution/bookings', None, None, K1)
    codes.append(st)
    if st == 429: hdr = call.last_headers; body429 = r; break
check('429 after 120 calls a minute, with Retry-After and JSON', 429 in codes and hdr and 'Retry-After' in hdr and isinstance(body429, dict) and body429.get('message'), (codes[-3:], hdr, body429))
codes = []
for _ in range(300):  # fixed 1-minute window: a run can straddle a reset, so keep going until a 429
    st, _ = call('GET', '/v2/partner/catalog', None, None, {'X-Api-Key': 'm4tp_' + secrets.token_hex(16)})
    codes.append(st)
    if st == 429: break
check('random fake keys share the IP limit (no bypass)', 429 in codes, codes[-3:])

srv.shutdown()
print('\nFAILURES:', fails or 'none')
