"""A stand-in for the Airportzo ext-services API, for tests on this machine only (never the real server: owner, 27 Nov 2026 "Don't book the ticket"):
python tests/api/airportzo_mock.py [port]   (default 5097)
Speaks the REAL shapes: get-business and pull-services as answered by Airportzo's server (pull-services answers come from the saved real sample
tests/api/airportzo_pull_sample.json, station renamed to the asked airport), create / get-detail / cancel-booking as in their Postman documents.
Every call needs HTTP Basic "mock-user:mock-pass" (else 401). create.php checks paid_amount against the sum of the prices (else 400
"Payment mismatch error !"), FETCHES the e_ticket URL (must be a PDF / image) and refuses a primary passenger named "... REFUSE" ("Order creation
error !"). Every request is kept with its headers (no passwords); GET /_requests lists them, POST /_reset clears them. (The real server's
Cloudflare also needs a normal User-Agent; that check is off here, the User-Agent is only recorded.)
"""
import base64, json, os, sys, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

AUTH = 'Basic ' + base64.b64encode(b'mock-user:mock-pass').decode()
SAMPLE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'airportzo_pull_sample.json'), encoding='utf-8'))
TOKEN = SAMPLE['journey_token']
requests, bookings = [], {}

def prices():
    out = {}
    for st in SAMPLE['station_data']:
        for s in st['service_collection']: out[s['service_token']] = (float(s['price_adult']), float(s['price_children']))
    return out
PRICES = prices()
POLICY = [{'hours_before_cancelling': 24, 'cancellation_fee_percentage': 0}, {'hours_before_cancelling': 6, 'cancellation_fee_percentage': 50}]

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body=None):
        raw = b'' if body is None else json.dumps(body).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(raw))); self.end_headers(); self.wfile.write(raw)
    def read(self):
        n = int(self.headers.get('Content-Length', 0) or 0)
        try: return json.loads(self.rfile.read(n) or b'{}')
        except Exception: return None
    def record(self, body):
        u = urlparse(self.path)
        requests.append({'method': self.command, 'path': u.path, 'query': {k: v[0] for k, v in parse_qs(u.query).items()}, 'auth': self.headers.get('Authorization') == AUTH,
                         'userAgent': self.headers.get('User-Agent'), 'accept': self.headers.get('Accept'), 'body': body})
        return u
    def do_GET(self):
        if self.path == '/_requests': return self.send(200, requests)
        return self.send(404, {'status_code': 404, 'message': 'Not found'})
    def do_PUT(self): self.handle_call()
    def do_POST(self):
        if self.path == '/_reset': requests.clear(); return self.send(200, {})
        self.handle_call()
    def handle_call(self):
        body = self.read(); u = self.record(body)
        if self.headers.get('Authorization') != AUTH: return self.send(401)
        p = u.path.replace('/ext-services', '')
        if p == '/services/get-business.php':
            legs = (body or {}).get('journey_array') or []
            if not legs or any(not l.get('flight_number') or not str(l.get('departure_terminal', '')).startswith('T') for l in legs): return self.send(400)
            def st(code, cat, term): return {'airport_code': code, 'airport_name': code + ' Airport', 'category_name': cat, 'country_code': 'IN', 'terminal_name': term, 'type_name': 'Domestic',
                                            'gmt': '+05:30', 'service_collection': [{'token': '9876543210', 'name': 'Meet and Greet'}, {'token': '6767676767', 'name': 'Porter'}]}
            data = [st(legs[0]['departure_airport'], 'Departure', legs[0]['departure_terminal'])]
            if len(legs) > 1: data.append(st(legs[0]['arrival_airport'], 'Transit', legs[0]['arrival_terminal']))
            data.append(st(legs[-1]['arrival_airport'], 'Arrival', legs[-1]['arrival_terminal']))
            return self.send(200, {'journey_token': TOKEN, 'data': data})
        if p == '/services/pull-services.php':
            if (body or {}).get('journey_token') != TOKEN: return self.send(400, {'status_code': 400, 'message': 'Journey token error !'})
            out = []
            for want in body.get('service_collection') or []:
                src = next((s for s in SAMPLE['station_data'] if s['category_name'] == want['category_name']), SAMPLE['station_data'][-1])
                out.append(dict(src, airport_code=want['airport_code']))
            return self.send(200, {'journey_token': TOKEN, 'journey_date': body.get('journey_date'), 'currency': body.get('currency'), 'station_data': out})
        if p == '/users-booking/create.php':
            b = body or {}
            if b.get('journey_token') != TOKEN: return self.send(400, {'status_code': 400, 'message': 'Order creation error !'})
            total = 0.0
            for st in b.get('station_array') or []:
                for s in st.get('service_array') or []:
                    pa, pc = PRICES.get(s.get('service_token'), (None, None))
                    if pa is None: return self.send(400, {'status_code': 400, 'message': 'Order creation error !'})
                    total += pa * int(s.get('adult_count') or 0) + pc * int(s.get('children_count') or 0)
            try: paid = float(b.get('paid_amount'))
            except Exception: paid = -1
            if abs(paid - total) > 0.01: return self.send(400, {'status_code': 400, 'message': 'Payment mismatch error !'})
            ticket = {'url': b.get('e_ticket'), 'status': None, 'bytes': 0, 'pdf': False}
            try:
                with urllib.request.urlopen(b.get('e_ticket'), timeout=10) as r:
                    data = r.read(); ticket.update(status=r.status, bytes=len(data), pdf=data[:4] == b'%PDF', type=r.headers.get('Content-Type'))
            except Exception as e: ticket['status'] = getattr(e, 'code', str(e))
            requests[-1]['eticket'] = ticket
            if ticket['status'] != 200: return self.send(428, {'status_code': 428, 'message': 'E-ticket error !'})
            primary = next((x for x in b.get('passenger_list') or [] if x.get('passenger_type') == 'Primary'), None)
            if not primary or 'REFUSE' in str(primary.get('name', '')).upper(): return self.send(400, {'status_code': 400, 'message': 'Order creation error !'})
            number = str(7114597279 + len(bookings))
            orders = [{'order_id': f'ORD{number}{i}', 'status': 'Confirmed', 'cancellation_policy_detail': POLICY} for i, _ in enumerate(b['station_array'])]
            bookings[number] = {'booking_number': number, 'status': 'Confirmed', 'price_detail': {'total': total}, 'airportzo_cancel_fee': 0,
                                'station_array': [{'airport_code': s['airport_code'], 'service_array': [o]} for s, o in zip(b['station_array'], orders)], '_total': total}
            return self.send(200, {'status_code': 200, 'message': 'Order placed successfuly !', 'data': {'journey': 'BOM - DEL', 'booking_number': number}})
        if p == '/users-booking/get-detail.php':
            bk = bookings.get(parse_qs(u.query).get('booking_number', [''])[0])
            if not bk: return self.send(400, {'status_code': 400, 'message': 'Booking number error !'})
            return self.send(200, {'status_code': 200, 'message': 'Success', 'data': {k: v for k, v in bk.items() if not k.startswith('_')}})
        if p == '/users-booking/cancel-booking.php':
            bk = bookings.get((body or {}).get('booking_number'))
            if not bk: return self.send(400, {'status_code': 400, 'message': 'Booking number error !'})
            bk['status'] = 'Cancelled'
            for st in bk['station_array']:
                for o in st['service_array']:
                    o.update(status='Cancelled', cancellation_fee=0, refunded_amount=bk['_total'])
            return self.send(200, {'status_code': 200, 'message': 'Booking cancelled !', 'data': {k: v for k, v in bk.items() if not k.startswith('_')}})
        return self.send(404, {'status_code': 404, 'message': 'Not found'})

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5097
ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
