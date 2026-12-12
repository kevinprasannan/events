"""The REAL Sports Events 365 client against a local stand-in (tests/api/sports365_mock.py, started here on 127.0.0.1:5098): checks what we SEND
(paths from their Postman collection, HTTP Basic + apiKey on every call, Accept JSON, the filter -> endpoint mapping, the POST /orders/create body
as in their sample, restriction texts, GET /orders/{id} delivery). The stand-in's answers are guessed shapes, so this does not prove their answers.
Start the API on a development server WITHOUT Sports365__Simulated (with a login entered, the real client is used) and Payments__Provider=Simulated:
   cd server/Marketplace4Travel.Api && Payments__Provider=Simulated dotnet run --launch-profile http
then:  python tests/api/sports365realcheck.py        (API=http://127.0.0.1:5093 for another port)
Sets the Sports Events 365 Test address to the stand-in and back to the sandbox at the end; MP4's account is switched off at the end."""
import json, sys, os, subprocess, time, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('API', 'http://127.0.0.1:5082') + '/api'
MOCK = 'http://127.0.0.1:5098'
fails = []
def call(m, p, t=None, b=None, base=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request((base or B) + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def reqs(): return call('GET', '/_requests', base=MOCK)[1]

mock = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'sports365_mock.py'), '5098'])
time.sleep(1.5)
admin = login('admin@marketplace4travel.com', 'Admin@1234'); buyer = login('buyer@demo.m4t')
s = call('GET', '/admin/supplier-apis/settings', admin)[1]
s['enabled'] = True
for t in s['types']:
    if t['code'] == 'SPORTS365': t['enabled'] = True; t['testUrl'] = MOCK
try:
    check('admin points the Sports Events 365 Test address at the stand-in', call('PUT', '/admin/supplier-apis/settings', admin, s)[0] == 200)
    st, m = call('PUT', '/admin/sports365/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 0, 'marginFixed': 0, 'username': 'mock-user', 'password': 'mock-pass',
                                                       'apiKey': 'mock-key', 'resellerName': 'Marketplace4Travel', 'resellerEmail': 'tickets@example.com', 'resellerPhone': '+91 90000 00000', 'resellerCountry': 'India'})
    check('MP4 account on with a login: the REAL client is used (not simulated)', st == 200 and not m['simulated'] and m['status'] == 'Live', (st, m))
    call('POST', '/_reset', base=MOCK, b={})
    st, t = call('POST', '/admin/sports365/mp4/test', admin, {})
    r = reqs()
    check('Test connection: GET /event-types then GET /events/major', st == 200 and t['ok'] and [x['path'] for x in r][:1] == ['/event-types'] and any(x['path'] == '/events/major' for x in r), (t, [x['path'] for x in r]))
    check('every call: Basic auth + apiKey + Accept JSON', r and all(x['auth'] and x['query'].get('apiKey') == 'mock-key' and 'application/json' in (x['accept'] or '') for x in r), r[:2])

    call('POST', '/_reset', base=MOCK, b={})
    st, cities = call('GET', '/sports365/lookup/cities?countryId=1001', buyer)
    check('lookup cities → GET /countries/1001/city (parsed)', st == 200 and cities == [{'id': '4002', 'name': 'London'}] and reqs()[0]['path'] == '/countries/1001/city', (cities, reqs()[:1]))
    call('GET', '/sports365/lookup/teams?tournamentId=2001&sportId=1000', buyer)
    tq = next(x for x in reqs() if x['path'] == '/participants')['query']
    check('lookup teams → GET /participants?tournamentId=&eventTypeId=', tq.get('tournamentId') == '2001' and tq.get('eventTypeId') == '1000', tq)

    paths = {}
    for name, q in [('tournament + city', {'tournamentId': '2001', 'cityId': '4002', 'countryId': '1001'}), ('team + country', {'teamId': '3001', 'countryId': '1001'}),
                    ('city', {'countryId': '1001', 'cityId': '4002'}), ('country', {'countryId': '1001'}), ('sport', {'sportId': '1000'}), ('nothing', {})]:
        call('POST', '/_reset', base=MOCK, b={})
        st, res = call('POST', '/sports365/search', buyer, q)
        ev = [x for x in reqs() if x['path'].startswith('/events')]
        paths[name] = (ev[0]['path'], ev[0]['query']) if ev else None
        if name == 'nothing': found = res
    check('search mapping: tournament + city → /events/tournament/{id}/city/{id}', paths['tournament + city'][0] == '/events/tournament/2001/city/4002', paths)
    check('search mapping: team + country → /events/participant/{id}/country/{id}', paths['team + country'][0] == '/events/participant/3001/country/1001', paths)
    check('search mapping: city → /events/city/{id}; country → /events/country/{id}; sport → /events/event-type/{id}; nothing → /events/major',
          paths['city'][0] == '/events/city/4002' and paths['country'][0] == '/events/country/1001' and paths['sport'][0] == '/events/event-type/1000' and paths['nothing'][0] == '/events/major', paths)
    check('search sends dateFrom / dateTo / currency / perPage', all(k in paths['nothing'][1] for k in ['dateFrom', 'dateTo', 'currency', 'perPage']), paths['nothing'])
    ev = next((e for e in found['events'] if e['eventId'] == '7001'), None)
    check('event parsed (name, teams, tournament, venue, city, country, start, from price)', ev and ev['homeTeam'] == 'Arsenal' and ev['awayTeam'] == 'Chelsea' and ev['tournament'] == 'Premier League'
          and ev['venue'] == 'Emirates Stadium' and ev['city'] == 'London' and ev['start'].endswith('T17:30:00') and ev['from'] == 120, ev)

    call('POST', '/_reset', base=MOCK, b={})
    st, tk = call('POST', '/sports365/search/tickets', buyer, {'eventToken': ev['eventToken']})
    o = (tk.get('options') or [None])[0] if st == 200 else None
    check('tickets: GET /tickets/7001?currency=INR; home-delivery-only option left out', st == 200 and len(tk['options']) == 1 and any(x['path'] == '/tickets/7001' and x['query'].get('currency') == 'INR' for x in reqs()), (st, tk))
    check('restriction text fetched: POST /languages/get-short-text {"id[]": 1200}', o and 'Home fans only.' in (o['restrictions'] or '')
          and any(x['path'] == '/languages/get-short-text' and x['body'] == {'id[]': 1200} for x in reqs()), (o, [x for x in reqs() if x['method'] == 'POST']))
    check('ticket parsed: even splits, passport needed, delivery name from /shipping-types', o and o['quantities'] == [2, 4, 6] and 'idNumber' in o['attendeeFields'] and o['delivery'] == 'E-ticket', o)

    call('POST', '/_reset', base=MOCK, b={})
    att = [{'name': f'John Smith {k}', 'nationalityId': '1003', 'dateOfBirth': '1990-01-01', 'passportNumber': f'P{k}', 'cityOfBirth': None} for k in (1, 2)]
    st, b = call('POST', '/sports365/book', buyer, {'offerId': o['offerId'], 'quantity': 2, 'attendees': att, 'customerName': 'API TEST', 'customerPhone': '+44 1234 567890',
                                                   'customerEmail': 'test@example.com', 'notes': 'TEST', 'payOnCredit': False})
    check('booked (pay online first)', st == 200 and b['status'] == 'Pending', (st, b))
    co = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b['bookingId']})[1]
    call('POST', '/payments/verify', buyer, {'paymentId': co['paymentId'], 'orderId': co['orderId'], 'gatewayPaymentId': 'pay_sim_real365', 'signature': 'simulated-success'})
    order = next((x for x in reqs() if x['path'] == '/orders/create'), None)
    body = order and order['body']
    expect = {'fullName': 'Marketplace4Travel', 'email': 'tickets@example.com', 'phone': '919000000000', 'country': 'India', 'ticketId': '244478', 'quantity': '2', 'deliveryId': '1006',
              'deliveryPrice': '0.0', 'ticketPrice': '6.0', 'orderTotalPrice': '12.0', 'currency': 'INR', 'shippingDetails': {'hotelDelivery': {}, 'homeDelivery': {}},
              'leadCustomerName': 'API TEST', 'leadCustomerEmail': 'test@example.com', 'purchaseAlertConfirmation': False}
    check('POST /orders/create body as in their sample (strings, reseller = MP4, lead customer)', body and all(body.get(k) == v for k, v in expect.items()) and 'insuranceId' not in body,
          {k: (body or {}).get(k) for k in expect})
    check('attendeesDetails: one per ticket, nationalityCountryId number, birthDate dd/MM/yyyy, passport', body and body['attendeesDetails'] == [
        {'fullName': f'John Smith {k}', 'nationalityCountryId': 1003, 'birthDate': '01/01/1990', 'passportNumber': f'P{k}', 'cityOfBirth': ''} for k in (1, 2)], body and body['attendeesDetails'])
    st, s1 = call('GET', f"/sports365/bookings/{b['bookingId']}", buyer)
    check('order id 9001 read from the answer', s1['orderId'] == '9001' and s1['status'] == 'Ordered', s1)
    st, pr = call('POST', f"/admin/sports365/bookings/{b['bookingId']}/poll", admin, {})
    st, s2 = call('GET', f"/sports365/bookings/{b['bookingId']}", buyer)
    check('GET /orders/9001 → delivered, ticket file stored', any(x['path'] == '/orders/9001' for x in reqs()) and s2['status'] == 'Delivered' and len(s2['files']) == 1, (pr, s2))
finally:
    for t in s['types']:
        if t['code'] == 'SPORTS365': t['testUrl'] = 'https://api-v2.sandbox365.com'
    call('PUT', '/admin/supplier-apis/settings', admin, s)
    call('PUT', '/admin/sports365/mp4', admin, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 0, 'clearLogin': True})
    mock.terminate()

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
