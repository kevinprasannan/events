"""Travellers' documents on any booking: passport / PAN front and back, other IDs, private files, chain parties only, uploader removes;
on an event booking. Run on fresh demo data: python tests/api/tdoccheck.py
"""
import json, sys, urllib.request as u, urllib.error, uuid
import evkit as ev
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'
fails = []


def call(m, p, t=None, b=None, raw=None, ctype='application/json'):
    r = u.Request(B + p, method=m, data=raw if raw is not None else (json.dumps(b).encode() if b is not None else None), headers={'Content-Type': ctype, **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); ct = res.headers.get('Content-Type', '')
            return res.status, (json.loads(body) if body and 'json' in ct else (ct, body))
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def up(t, bid, fields, content=PDF, name='p.pdf', ctype='application/pdf'):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', f'/bookings/{bid}/traveller-docs', t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']


buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); globe = login('globe@eventgaruda.com')
inv = call('GET', '/inventory', coastal)[1]
ek = next(i for i in inv if i['title'].startswith(ev.FEST))
st, b = call('POST', '/bookings', buyer, ev.booking(buyer, ek['id'], 2, names=['Ravi Kumar', 'Mala Kumar'], customer='Ravi'))
check('event booked for two guests', st == 200, b)
st, d = call('GET', f"/bookings/{b['id']}/traveller-docs", buyer)
check('two travellers, no documents yet', st == 200 and [t['name'] for t in d['travellers']] == ['Ravi Kumar', 'Mala Kumar'] and d['canUpload'] and not d['travellers'][0]['documents'], d)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Passport'})
check('passport needs the side', st == 400 and 'front or back' in r['message'], r)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Passport', 'part': 'Front'})
check('passport front uploaded', st == 200, r)
up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'Passport', 'part': 'Back'}, name='back.pdf')
st, r = up(buyer, b['id'], {'travellerIndex': 1, 'docType': 'Other', 'part': 'Aadhaar card'})
check('other ID with its name for traveller 2', st == 200, r)
st, r = up(buyer, b['id'], {'travellerIndex': 5, 'docType': 'Passport', 'part': 'Front'})
check('traveller must be on the booking', st == 400, r)
st, r = up(buyer, b['id'], {'travellerIndex': 0, 'docType': 'PanCard', 'part': 'Front'}, content=b'not an image', name='x.png', ctype='image/png')
check('fake file refused', st == 400, r)
st, d2 = call('GET', f"/bookings/{b['id']}/traveller-docs", coastal)
docs0 = d2['travellers'][0]['documents'] if st == 200 else []
check('seller sees the documents', st == 200 and {x['part'] for x in docs0} == {'Front', 'Back'} and d2['travellers'][1]['documents'][0]['part'] == 'Aadhaar card', d2)
st, f = call('GET', f"/traveller-docs/{docs0[0]['id']}/file", coastal)
check('seller opens the passport (private file)', st == 200 and f[0] == 'application/pdf', st)
check('other agencies cannot see or open them', call('GET', f"/bookings/{b['id']}/traveller-docs", globe)[0] == 404 and call('GET', f"/traveller-docs/{docs0[0]['id']}/file", globe)[0] == 404, None)
check('seller cannot delete the buyer\'s upload', call('DELETE', f"/traveller-docs/{docs0[0]['id']}", coastal)[0] == 404, None)
st, r = call('DELETE', f"/traveller-docs/{docs0[0]['id']}", buyer)
check('uploader removes it', st == 204 and len(call('GET', f"/bookings/{b['id']}/traveller-docs", buyer)[1]['travellers'][0]['documents']) == 1, st)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
