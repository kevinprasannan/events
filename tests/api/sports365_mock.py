"""A stand-in for the Sports Events 365 API v2 (paths from their Postman collection), for tests on this machine only:
python tests/api/sports365_mock.py [port]   (default 5098)
Every call needs HTTP Basic "mock-user:mock-pass" and ?apiKey=mock-key, else 401. The ANSWER shapes are a guess (their collection has no example
answers), in the shapes Sports365Parse reads. Every request is kept; GET /_requests lists them, POST /_reset clears them.
"""
import base64, json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
import datetime

requests = []
AUTH = 'Basic ' + base64.b64encode(b'mock-user:mock-pass').decode()
D = (datetime.date.today() + datetime.timedelta(days=30)).isoformat()
EVENT = {'id': 7001, 'name': 'Arsenal vs Chelsea', 'dateTime': f'{D}T17:30:00', 'eventType': {'id': 1000, 'name': 'Football'},
         'tournament': {'id': 2001, 'name': 'Premier League'}, 'participants': [{'id': 3001, 'name': 'Arsenal', 'isHome': True}, {'id': 3002, 'name': 'Chelsea'}],
         'venue': {'id': 5001, 'name': 'Emirates Stadium'}, 'city': {'id': 4002, 'name': 'London'}, 'country': {'id': 1001, 'name': 'United Kingdom'},
         'minPrice': 120.0, 'currency': 'INR'}
TICKETS = [{'id': 244478, 'categoryName': 'Longside Lower', 'price': '6.0', 'currency': 'INR', 'quantity': 6, 'sellingLimitation': 'even',
            'deliveryId': 1006, 'deliveryPrice': 0, 'deliveryDate': (datetime.date.today() + datetime.timedelta(days=25)).strftime('%d/%m/%Y'),
            'categoryRestrictionIds': [1200], 'requiresPassport': True},
           {'id': 244479, 'categoryName': 'Home delivery only', 'price': 9, 'currency': 'INR', 'quantity': 4, 'shippingMethods': [{'id': 1002, 'price': 10}]}]
LISTS = {'/event-types': [{'id': 1000, 'name': 'Football'}], '/countries': [{'id': 1001, 'name': 'United Kingdom'}, {'id': 1003, 'name': 'Israel'}],
         '/shipping-types': [{'id': 1006, 'name': 'E-ticket'}, {'id': 1002, 'name': 'Home delivery'}], '/tournaments': [{'id': 2001, 'name': 'Premier League'}],
         '/participants': [{'id': 3001, 'name': 'Arsenal'}], '/countries/1001/city': [{'id': 4002, 'name': 'London'}]}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, ctype='application/json'):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(raw))); self.end_headers(); self.wfile.write(raw)
    def record(self, body=None):
        u = urlparse(self.path); q = parse_qs(u.query)
        requests.append({'method': self.command, 'path': u.path, 'query': {k: v[0] for k, v in q.items()}, 'auth': self.headers.get('Authorization') == AUTH,
                         'accept': self.headers.get('Accept'), 'body': body})
        return u.path, q
    def ok(self, q): return self.headers.get('Authorization') == AUTH and q.get('apiKey', [''])[0] == 'mock-key'
    def do_GET(self):
        if self.path == '/_requests': return self.send(200, requests)
        path, q = self.record()
        if not self.ok(q): return self.send(401, {'message': 'Unauthorized'})
        page = int(q.get('page', ['1'])[0])
        if path in LISTS: return self.send(200, {'data': LISTS[path] if page == 1 else []})
        if path.startswith('/events/'): return self.send(200, {'data': [EVENT] if page == 1 else []})
        if path == '/tickets/7001': return self.send(200, {'data': TICKETS})
        if path == '/orders/9001': return self.send(200, {'data': {'id': 9001, 'status': 'Delivered', 'tickets': [{'name': 'ticket-1.pdf', 'content': base64.b64encode(b'%PDF-1.4 mock').decode()}]}})
        return self.send(404, {'message': 'Not found'})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        if self.path == '/_reset': requests.clear(); return self.send(200, {})
        path, q = self.record(body)
        if not self.ok(q): return self.send(401, {'message': 'Unauthorized'})
        if path == '/languages/get-short-text': return self.send(200, {'data': {'1200': 'Home fans only.'}})
        if path == '/orders/create': return self.send(200, {'data': {'orderId': 9001, 'status': 'Pending'}})
        return self.send(404, {'message': 'Not found'})

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5098
HTTPServer(('127.0.0.1', PORT), H).serve_forever()
