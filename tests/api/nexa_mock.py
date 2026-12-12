"""A stand-in for the NEXA external API (developer guide v1.0), for tests on this machine only: python tests/api/nexa_mock.py [port]
POST /api/external/messages/send with X-Api-Key. Key "nxs_test_ok" works; any other key = 401 INVALID_API_KEY. templateName "missing" =
404 TEMPLATE_NOT_FOUND; a number ending 429 gets one 429 RATE_LIMIT_EXCEEDED, then succeeds. Every request is kept; GET /_requests lists them.
"""
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

requests, seen429 = [], set()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body):
        raw = json.dumps(body).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(raw))); self.end_headers(); self.wfile.write(raw)
    def do_GET(self):
        if self.path == '/_requests': self.send(200, requests)
        else: self.send(404, {})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        if self.path == '/_reset': requests.clear(); seen429.clear(); return self.send(200, {})
        if self.path != '/api/external/messages/send': return self.send(404, {'success': False, 'errorCode': 'NOT_FOUND', 'message': 'No such path', 'data': None})
        key = self.headers.get('X-Api-Key')
        requests.append({'key': key, 'contentType': self.headers.get('Content-Type'), 'body': body})
        if not key: return self.send(401, {'success': False, 'message': 'API key required', 'errorCode': 'API_KEY_REQUIRED'})
        if key != 'nxs_test_ok': return self.send(401, {'success': False, 'message': 'Invalid API key', 'errorCode': 'INVALID_API_KEY'})
        to = body.get('toNumber', '')
        if to.endswith('429') and to not in seen429:
            seen429.add(to); return self.send(429, {'success': False, 'message': 'Too many requests', 'errorCode': 'RATE_LIMIT_EXCEEDED'})
        if body.get('templateName') == 'missing': return self.send(404, {'success': False, 'message': 'Template not found', 'errorCode': 'TEMPLATE_NOT_FOUND', 'data': None})
        if body.get('templateName', '').endswith('otp') and not body.get('otpCode'): return self.send(400, {'success': False, 'message': 'otpCode required', 'errorCode': 'OTP_CODE_REQUIRED', 'data': None})
        self.send(200, {'success': True, 'message': None, 'errorCode': None, 'data': {'messageLogId': 5800 + len(requests), 'metaMessageId': f'wamid.TEST{len(requests)}', 'status': 'Sent'}})

HTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 5099), H).serve_forever()
