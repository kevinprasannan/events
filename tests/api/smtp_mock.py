"""A stand-in mail server for tests/api/mailguardcheck.py (no TLS, no login): 127.0.0.1:5096 refuses every email like a blocked mailbox
("554 5.7.1 Unusual activity"), 127.0.0.1:5097 accepts them. Each accepted email is one JSON line (port, to, subject) in the file given as the
first argument. Usage: python tests/api/smtp_mock.py <out.jsonl>
"""
import json, socketserver, sys, threading
from email import message_from_bytes
from email.header import decode_header, make_header

OUT = sys.argv[1] if len(sys.argv) > 1 else 'smtp_mock.jsonl'
lock = threading.Lock()

class Handler(socketserver.StreamRequestHandler):
    def send(self, line): self.wfile.write((line + '\r\n').encode()); self.wfile.flush()
    def handle(self):
        port = self.server.server_address[1]
        blocked = port == 5096
        self.send('220 mock ESMTP')
        rcpt = []
        while True:
            line = self.rfile.readline()
            if not line: return
            cmd = line.decode(errors='replace').strip()
            up = cmd.upper()
            if up.startswith('EHLO') or up.startswith('HELO'): self.send('250-mock\r\n250 8BITMIME')
            elif up.startswith('MAIL FROM'):
                self.send('554 5.7.1 Unusual activity detected: sending blocked' if blocked else '250 OK')
            elif up.startswith('RCPT TO'): rcpt.append(cmd.split(':', 1)[1].strip(' <>')); self.send('250 OK')
            elif up == 'DATA':
                self.send('354 go ahead')
                data = b''
                while True:
                    l = self.rfile.readline()
                    if l in (b'.\r\n', b'.\n') or not l: break
                    data += l
                msg = message_from_bytes(data)
                subject = str(make_header(decode_header(msg.get('Subject', ''))))
                with lock, open(OUT, 'a', encoding='utf-8') as f:
                    f.write(json.dumps({'port': port, 'to': rcpt[-1] if rcpt else '', 'subject': subject}) + '\n')
                rcpt = []
                self.send('250 queued')
            elif up == 'RSET': rcpt = []; self.send('250 OK')
            elif up == 'QUIT': self.send('221 bye'); return
            else: self.send('250 OK')

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

if __name__ == '__main__':
    servers = [Server(('127.0.0.1', p), Handler) for p in (5096, 5097)]
    for s in servers: threading.Thread(target=s.serve_forever, daemon=True).start()
    print('smtp mock on 5096 (blocked) and 5097 (accepts)', flush=True)
    threading.Event().wait()
