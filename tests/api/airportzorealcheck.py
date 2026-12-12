"""The REAL Airportzo client against a local stand-in (tests/api/airportzo_mock.py, started here on 127.0.0.1:5097). NEVER points at Airportzo's
own server (owner, 27 Nov 2026: "Don't book the ticket"). Checks what we SEND (HTTP Basic, User-Agent Marketplace4Travel/1.0, Accept JSON,
get-business journey legs, pull-services body, create.php body with paid_amount = their exact total and an e_ticket link the stand-in fetches,
get-detail, cancel-booking) and that the answers in the real shapes (the saved real pull-services sample) are read.
Start the API on a development server WITHOUT Airportzo__Simulated (with a login entered, the real client is used), with simulated payments and
App__BaseUrl = the API's own address (the stand-in fetches the e-ticket link from it), e.g.
   cd server/Marketplace4Travel.Api && Payments__Provider=Simulated App__BaseUrl=http://127.0.0.1:5082 dotnet run --launch-profile http
then:  python tests/api/airportzorealcheck.py      (API=http://127.0.0.1:5106 for another copy; M4T_DB=<path of the SQLite file> also checks expiry)
Sets the Airportzo Test address to the stand-in and back to the documents' address at the end; everything is switched off at the end."""
import json, sys, os, subprocess, time, datetime, sqlite3, uuid, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('API', 'http://127.0.0.1:5082'); B = API + '/api'
MOCK = 'http://127.0.0.1:5097'
DOCS = 'https://airportzo.net.in/ext-services'
fails = []
def call(m, p, t=None, b=None, base=None, files=None, raw=False):
    h = {**({'Authorization': 'Bearer ' + t} if t else {})}
    data = None
    if files:
        bd = uuid.uuid4().hex; name, content, ctype = files
        data = (f'--{bd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n').encode() + content + f'\r\n--{bd}--\r\n'.encode()
        h['Content-Type'] = f'multipart/form-data; boundary={bd}'
    elif b is not None: data = json.dumps(b).encode(); h['Content-Type'] = 'application/json'
    r = u.Request((base or B) + p, method=m, data=data, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read()
            if raw: return res.status, body
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, body
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def reqs(path=None): return [r for r in call('GET', '/_requests', base=MOCK)[1] if path is None or r['path'].endswith(path)]

PDF = b'%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
mock = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'airportzo_mock.py'), '5097'])
time.sleep(1.5)
admin = login('admin@marketplace4travel.com', 'Admin@1234'); buyer = login('buyer@demo.m4t')
def set_type(on, url):
    s = call('GET', '/admin/supplier-apis/settings', admin)[1]; s['enabled'] = True
    for t in s['types']:
        if t['code'] == 'AIRPORTZO': t['enabled'] = on; t['testUrl'] = url
    return call('PUT', '/admin/supplier-apis/settings', admin, s)[0]
date = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
Q = {'serviceType': 'Arrival', 'airport': 'DEL', 'terminal': '1', 'date': date, 'time': '12:10', 'adults': 2, 'children': 1, 'infants': 0, 'bags': 2, 'flightNumber': '6E 368', 'otherAirport': 'BOM'}
try:
    check('admin points the Airportzo Test address at the stand-in', set_type(True, MOCK + '/ext-services') == 200)
    st, m = call('PUT', '/admin/airportzo/mp4', admin, {'enabled': True, 'environment': 'Test', 'marginPercent': 0, 'marginFixed': 0, 'username': 'mock-user', 'password': 'mock-pass'})
    check('MP4 account on with a login: the REAL client is used (not simulated)', st == 200 and not m['simulated'] and m['status'] == 'Live', (st, m))
    call('POST', '/_reset', base=MOCK, b={})
    st, tr = call('POST', '/admin/airportzo/mp4/test', admin, {'airport': 'DEL', 'serviceType': 'Arrival'})
    check('"Test connection" reads the real pull-services answer', st == 200 and tr['ok'] and tr['flights'] == 4, (st, tr))
    gb, ps = reqs('get-business.php'), reqs('pull-services.php')
    check('every call: HTTP Basic, User-Agent Marketplace4Travel/1.0, Accept JSON',
          gb and ps and all(r['auth'] and r['userAgent'] == 'Marketplace4Travel/1.0' and 'application/json' in (r['accept'] or '') for r in gb + ps), (gb[:1], ps[:1]))
    leg = gb[0]['body']['journey_array'][0] if gb else {}
    check('get-business: one leg BOM → DEL with terminals "T1", "yyyy-MM-dd HH:mm:ss" times, flight number',
          leg.get('departure_airport') == 'BOM' and leg.get('arrival_airport') == 'DEL' and leg.get('arrival_terminal') == 'T1' and len(leg.get('arrival_datetime', '')) == 19 and leg.get('flight_number'), leg)
    pb = ps[0]['body'] if ps else {}
    check('pull-services: journey token, "date 00:00:00", INR, only our station and its service tokens',
          pb.get('journey_token') == '906c0dc5f3' and pb.get('journey_date', '').endswith('00:00:00') and pb.get('currency') == 'INR'
          and pb.get('service_collection') == [{'airport_code': 'DEL', 'category_name': 'Arrival', 'services': ['9876543210', '6767676767']}], pb)

    call('POST', '/_reset', base=MOCK, b={})
    r = call('POST', '/airport/search', buyer, Q)[1]
    azo = [o for o in r['live'] if o.get('supplier') == 'Airportzo']
    names = sorted(o['name'] for o in azo)
    check('search: the 4 real DEL Arrival services, named from category + package type + business names',
          len(azo) == 4 and 'Arrival · Bundle: Porter, Meet and Greet, Buggy Transfer' in names and 'Arrival · Individual: Lounge' in names, names)
    o = next(x for x in azo if x['name'] == 'Arrival · Bundle: Porter, Meet and Greet, Buggy Transfer' and x['adultPrice'] == 2600)
    check('party price = 2 × 2600 + 1 × 1820 (prices incl. GST, MP4 margin 0)', abs(o['price'] - 7020) < 0.01, o['price'])
    st, up = call('POST', '/airportzo/eticket', buyer, files=('ticket.pdf', PDF, 'application/pdf'))
    def book(last='KUMAR'):
        return call('POST', '/airportzo/book', buyer, {'offerId': o['offerId'], 'lead': {'title': 'Mr', 'firstName': 'Ravi', 'lastName': last, 'dateOfBirth': '1985-11-13', 'email': 'ravi@example.com', 'mobile': '+91 98450 11000'},
            'passengers': [{'name': 'Asha Kumar', 'dateOfBirth': '1990-01-02'}], 'journey': None, 'eTicketRef': up['ref'], 'customerPhone': '+919845011000', 'payOnCredit': False})
    st, b = book()
    c = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b['bookingId']})[1]
    call('POST', '/payments/verify', buyer, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': f"pay_sim_azr_{b['bookingId']}", 'signature': 'simulated-success'})
    s1 = call('GET', f"/airportzo/bookings/{b['bookingId']}", buyer)[1]
    check('paid → sent with the real client: booking number from their answer', s1['status'] == 'Booked' and s1['bookingNumber'] == '7114597279', s1)
    cr = reqs('create.php'); body = cr[-1]['body'] if cr else {}
    check('create.php: paid_amount = their exact total ("7020"), currency INR, journey token', body.get('paid_amount') == '7020' and body.get('currency') == 'INR' and body.get('journey_token') == '906c0dc5f3', body.get('paid_amount'))
    p0 = (body.get('passenger_list') or [{}])[0]
    check('create.php: primary passenger with title, name, +91 + mobile digits, email, date of birth; second passenger',
          p0.get('passenger_type') == 'Primary' and p0.get('name') == 'Ravi KUMAR' and p0.get('country_code') == '+91' and p0.get('mobile_number') == '9845011000'
          and p0.get('date_of_birth') == '1985-11-13' and len(body.get('passenger_list')) == 2, body.get('passenger_list'))
    sv = ((body.get('station_array') or [{}])[0].get('service_array') or [{}])[0]
    check('create.php: station DEL Arrival T1 Domestic, service token, 2 adults + 1 child, service time',
          body['station_array'][0].get('airport_code') == 'DEL' and body['station_array'][0].get('type_name') == 'Domestic' and sv.get('adult_count') == 2 and sv.get('children_count') == 1
          and sv.get('service_date_time') == f'{date} 12:10:00' and sv.get('service_token') == 'NXAST26J5K', body.get('station_array'))
    et = cr[-1].get('eticket') if cr else {}
    check('the stand-in fetched the e_ticket link: 200, the PDF', et.get('status') == 200 and et.get('pdf') and '/api/airport/eticket/' in (et.get('url') or ''), et)
    link = et.get('url') or ''
    st, raw = call('GET', '', base=link, raw=True)
    check('the e-ticket link works without a login', st == 200 and raw[:4] == b'%PDF', st)
    st, s2 = call('POST', f"/airportzo/bookings/{b['bookingId']}/check", buyer)
    check('Check status: get-detail?booking_number=…; policy read from the answer', st == 200 and s2['remoteStatus'] == 'Confirmed' and any('50%' in x for x in s2['policy'])
          and reqs('get-detail.php')[-1]['query'].get('booking_number') == '7114597279', (st, s2))
    st, _ = call('POST', f"/admin/airportzo/bookings/{b['bookingId']}/cancel", admin, {'note': 'Test cancel'})
    s3 = call('GET', f"/airportzo/bookings/{b['bookingId']}", admin)[1]
    cb = reqs('cancel-booking.php')
    check('admin Cancel & refund: PUT cancel-booking {booking_number}; refunded amount read; refund due',
          cb and cb[-1]['method'] == 'PUT' and cb[-1]['body'] == {'booking_number': '7114597279'} and s3['status'] == 'RefundDue' and s3['refundedAmount'] == 7020, (cb[-1:], s3))
    rows = call('GET', '/admin/airportzo/bookings', admin)[1]
    check('admin list counts the e-ticket fetches', next(x for x in rows if x['bookingId'] == b['bookingId'])['eTicketFetches'] >= 2, rows[:1])
    if os.environ.get('M4T_DB'):
        con = sqlite3.connect(os.environ['M4T_DB']); con.execute('UPDATE AirportzoBookings SET ETicketExpiresAt = ? WHERE BookingId = ?', ('2020-01-01 00:00:00', b['bookingId'])); con.commit(); con.close()
        check('an expired e-ticket link = 404', call('GET', '', base=link, raw=True)[0] == 404)
    st, up = call('POST', '/airportzo/eticket', buyer, files=('ticket.pdf', PDF, 'application/pdf'))
    o = next(x for x in call('POST', '/airport/search', buyer, Q)[1]['live'] if x.get('supplier') == 'Airportzo')
    st, b2 = book('REFUSE')
    c = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b2['bookingId']})[1]
    call('POST', '/payments/verify', buyer, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': f"pay_sim_azr_{b2['bookingId']}", 'signature': 'simulated-success'})
    s4 = call('GET', f"/airportzo/bookings/{b2['bookingId']}", admin)[1]
    check('their refusal ("Order creation error !") after payment → refund due, their message kept', s4['status'] == 'RefundDue' and 'Order creation error' in (s4['error'] or ''), s4)
finally:
    call('PUT', '/admin/airportzo/mp4', admin, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 0, 'clearLogin': True})
    set_type(False, DOCS)
    mock.terminate()
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
