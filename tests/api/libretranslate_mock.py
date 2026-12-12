"""A stand-in for a LibreTranslate server (multilingual, 29 Nov 2026): POST /translate {q, source, target, format, api_key?} →
{translatedText}. Answers "[lt-<target>] <text>". Refuses "zh-Hans" (like older servers) so the "zh" retry is exercised.
Usage: python tests/api/libretranslate_mock.py [port]   (default 5095, 127.0.0.1 only)
"""
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        if self.path != '/translate':
            self.send_response(404); self.end_headers(); return
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        target = body.get('target')
        if target not in ('ar', 'zh', 'hi'):
            self.send_response(400); self.send_header('Content-Type', 'application/json'); self.end_headers()
            self.wfile.write(json.dumps({'error': f'{target} is not supported'}).encode()); return
        q = body.get('q')
        out = [f'[lt-{target}] {x}' for x in q] if isinstance(q, list) else f'[lt-{target}] {q}'
        data = json.dumps({'translatedText': out}, ensure_ascii=False).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers()
        self.wfile.write(data)

port = int(sys.argv[1]) if len(sys.argv) > 1 else 5095
HTTPServer(('127.0.0.1', port), H).serve_forever()
