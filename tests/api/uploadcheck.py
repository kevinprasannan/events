"""File uploads (owner, 26 Nov 2026): risky PDFs refused, photos cleaned (EXIF / GPS / hidden data gone, turned upright), admin sizes,
uploads per hour / day and storage per agency (+ admin alert), Admin → File uploads (Super admin saves), /api/uploads/limits.
Needs Pillow (pip install pillow). Run on a normally started API with demo data: python tests/api/uploadcheck.py
(another address: set M4T_API=http://127.0.0.1:5096/api). Changes the upload settings and puts the defaults back at the end.
"""
import io, json, os, sys, uuid, zlib, urllib.request as u, urllib.error
from PIL import Image
sys.stdout.reconfigure(encoding='utf-8')
B = os.environ.get('M4T_API', 'http://127.0.0.1:5082/api')
ROOT = B[:-4]
fails = []
DEFAULTS = {'picturesMb': 5, 'travellersMb': 8, 'visaMb': 8, 'paymentsMb': 8, 'kycMb': 5, 'ticketsMb': 5, 'importMb': 5, 'ocrMb': 6,
            'perHour': 60, 'perDay': 300, 'storageMb': 2048, 'checkPdf': True, 'cleanPhotos': True}


def call(m, p, t=None, b=None, raw=None, ctype='application/json'):
    r = u.Request((p if p.startswith('http') else B + p), method=m, data=raw if raw is not None else (json.dumps(b).encode() if b is not None else None),
                  headers={'Content-Type': ctype, **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); ct = res.headers.get('Content-Type', '')
            return res.status, (json.loads(body) if body and 'json' in ct else body)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode(errors='replace')[:300]


def multipart(path, t, content, name, ctype, fields=None):
    bnd = uuid.uuid4().hex
    body = b''.join(f'--{bnd}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in (fields or {}).items())
    body += f'--{bnd}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + content + f'\r\n--{bnd}--\r\n'.encode()
    return call('POST', path, t, raw=body, ctype=f'multipart/form-data; boundary={bnd}')


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(info)[:400]}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def msg(r): return (r or {}).get('message', '') if isinstance(r, dict) else str(r)


def pdf(extra=b'', pad=0):
    body = b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R' + extra + b'>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n'
    if pad: body += b'%' + b'x' * pad + b'\n'
    return body + b'trailer<</Root 1 0 R>>\n%%EOF\n'


def objstm_pdf(inner):
    data = zlib.compress(b'3 0 ' + inner)
    return (b'%PDF-1.5\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n'
            b'4 0 obj<</Type/ObjStm/N 1/First 4/Filter/FlateDecode/Length ' + str(len(data)).encode() + b'>>stream\n' + data + b'\nendstream\nendobj\n'
            b'trailer<</Root 1 0 R>>\n%%EOF\n')


def jpeg_with_exif(w=40, h=20):
    im = Image.new('RGB', (w, h), (200, 30, 30))
    exif = Image.Exif()
    exif[0x0112] = 6                                   # orientation: rotate 90° clockwise to view
    exif[0x010F] = 'SecretCameraMaker'
    exif[0x8825] = {1: 'N', 2: (12.0, 58.0, 3.0), 3: 'E', 4: (77.0, 35.0, 1.0)}  # GPS
    out = io.BytesIO(); im.save(out, 'JPEG', exif=exif.tobytes(), quality=95)
    return out.getvalue()


admin = login('admin@eventgaruda.com', 'Admin@1234')
sky = login('skyline@eventgaruda.com'); buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com')
st, r = call('PUT', '/admin/uploads/settings', admin, DEFAULTS)
check('Super admin saves the upload settings', st == 200 and r['settings']['perHour'] == 60, (st, r))

# ---- limits endpoint
st, lim = call('GET', '/uploads/limits', sky)
check('limits endpoint gives the size per area', st == 200 and lim['mb']['pictures'] == 5 and lim['mb']['travellers'] == 8 and lim['storageMb'] == 2048, lim)

# ---- clean photos
src = jpeg_with_exif()
check('test JPEG carries EXIF + GPS', b'Exif' in src and b'SecretCameraMaker' in src)
st, r = multipart('/uploads', sky, src + b'HIDDEN-APPENDED-PAYLOAD', 'p.jpg', 'image/jpeg')
check('clean JPEG accepted on /api/uploads', st == 200 and r['url'].startswith('/uploads/'), (st, r))
if st == 200:
    st2, saved = call('GET', ROOT + r['url'])
    im = Image.open(io.BytesIO(saved)) if st2 == 200 else None
    check('stored picture has no EXIF / GPS / maker', st2 == 200 and b'Exif' not in saved and b'SecretCameraMaker' not in saved and not im.getexif(), (st2, saved[:40]))
    check('appended hidden data is gone', b'HIDDEN-APPENDED-PAYLOAD' not in saved)
    check('photo turned upright (40x20 with orientation 6 → 20x40)', im is not None and im.size == (20, 40), im and im.size)
png = io.BytesIO(); pim = Image.new('RGBA', (30, 30), (0, 128, 255, 128))
from PIL import PngImagePlugin
meta = PngImagePlugin.PngInfo(); meta.add_text('Comment', 'secret-png-text')
pim.save(png, 'PNG', pnginfo=meta)
st, r = multipart('/uploads', sky, png.getvalue(), 'p.png', 'image/png')
st2, saved = call('GET', ROOT + r['url']) if st == 200 else (0, b'')
check('PNG accepted, text chunks removed, still a PNG', st == 200 and saved[:4] == b'\x89PNG' and b'secret-png-text' not in saved, (st, r))
st, r = multipart('/uploads', sky, b'\x89PNG\r\n\x1a\n' + b'\x00' * 64, 'bad.png', 'image/png')
check('picture that cannot be read is refused', st == 400 and 'could not be read' in msg(r), (st, r))
st, r = multipart('/uploads', sky, b'MZ\x90\x00' + b'\x00' * 200, 'evil.png', 'image/png')
check('renamed .exe refused', st == 400, (st, r))
st, r = multipart('/uploads', sky, b'MZ\x90\x00' + b'\x00' * 200, 'evil.exe', 'application/octet-stream')
check('.exe type refused', st == 400 and 'allowed' in msg(r), (st, r))

# ---- risky PDFs
st, r = multipart('/uploads', sky, pdf(), 'ok.pdf', 'application/pdf')
check('normal PDF accepted', st == 200, (st, r))
st, r = multipart('/uploads', sky, pdf(b'/Encrypt 9 0 R'), 'bank.pdf', 'application/pdf')
check('password-protected (encrypted) PDF accepted', st == 200, (st, r))
st, r = multipart('/uploads', sky, pdf(b'/URI(https://example.com)'), 'link.pdf', 'application/pdf')
check('PDF with a normal link accepted', st == 200, (st, r))
for label, body in [('/JavaScript', pdf(b'/OpenAction<</S/JavaScript/JS(app.alert(1))>>')), ('/EmbeddedFile', pdf(b'/Names<</EmbeddedFiles 5 0 R>>')),
                    ('hex-escaped /J#61vaScript', pdf(b'/OpenAction<</S/J#61vaScript/J#53(x)>>')), ('/Launch', pdf(b'/OpenAction<</S/Launch/F(cmd.exe)>>')),
                    ('/AA', pdf(b'/AA<</O 7 0 R>>')), ('/JS inside a compressed object stream', objstm_pdf(b'<</S/JavaScript/JS(app.alert(1))>>'))]:
    st, r = multipart('/uploads', sky, body, 'x.pdf', 'application/pdf')
    check(f'PDF with {label} refused on /api/uploads', st == 400 and "scripts or attachments" in msg(r), (st, r))
st, r = multipart('/uploads', sky, b'%PDF-1.4\n1 0 obj<<>>endobj\n', 'cut.pdf', 'application/pdf')
check('PDF without %%EOF refused', st == 400, (st, r))

# ---- traveller documents (private) use the same checks
inv = call('GET', '/inventory', coastal)[1]
ek = next(i for i in inv if 'EK 511 (Coastal block)' in i['title'])
st, b = call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': 1, 'travelDate': None, 'customerName': 'Ravi', 'customerPhone': '+919876543210', 'notes': None,
                                          'travellers': [{'name': 'Ravi Kumar'}]})
check('booking for traveller documents', st == 200, b)
bid = b['id'] if st == 200 else 0
td = lambda content, name, ctype: multipart(f'/bookings/{bid}/traveller-docs', buyer, content, name, ctype, {'travellerIndex': 0, 'docType': 'Passport', 'part': 'Front'})
st, r = td(pdf(b'/OpenAction<</S/JavaScript/JS(x)>>'), 'pass.pdf', 'application/pdf')
check('PDF with /JavaScript refused on traveller documents', st == 400 and "scripts or attachments" in msg(r), (st, r))
st, r = td(pdf(b'/Names<</EmbeddedFiles 5 0 R>>'), 'pass.pdf', 'application/pdf')
check('PDF with /EmbeddedFile refused on traveller documents', st == 400 and "scripts or attachments" in msg(r), (st, r))
st, r = td(pdf(), 'pass.pdf', 'application/pdf')
check('normal PDF accepted on traveller documents', st == 200, (st, r))
st, r = td(jpeg_with_exif(), 'pass.jpg', 'image/jpeg')
check('passport photo accepted on traveller documents', st == 200, (st, r))
st, d = call('GET', f'/bookings/{bid}/traveller-docs', buyer)
docs = d['travellers'][0]['documents'] if st == 200 else []
jpg = next((x for x in docs if x['fileName'] == 'pass.jpg'), None)
if jpg:
    st, f = call('GET', f"/traveller-docs/{jpg['id']}/file", buyer)
    check('stored passport photo has no EXIF / GPS', st == 200 and b'Exif' not in f and b'SecretCameraMaker' not in f, (st, f[:20] if isinstance(f, bytes) else f))
else: check('stored passport photo listed', False, docs)

# ---- size from the admin setting
big = pdf(pad=1_500_000)
st, r = call('PUT', '/admin/uploads/settings', admin, {**DEFAULTS, 'picturesMb': 1})
st, r = multipart('/uploads', sky, big, 'big.pdf', 'application/pdf')
check('1.5 MB refused when the pictures limit is 1 MB', st == 400 and '1 MB' in msg(r), (st, r))
call('PUT', '/admin/uploads/settings', admin, {**DEFAULTS, 'picturesMb': 2})
st, r = multipart('/uploads', sky, big, 'big.pdf', 'application/pdf')
check('1.5 MB accepted when the limit is 2 MB', st == 200, (st, r))
st, r = call('PUT', '/admin/uploads/settings', admin, {**DEFAULTS, 'picturesMb': 99})
check('sizes are kept within 1–25 MB', st == 200 and r['settings']['picturesMb'] == 25, r)
st, lim = call('GET', '/uploads/limits', sky)
check('limits endpoint follows the setting', lim['mb']['pictures'] == 25, lim)

# ---- uploads per hour (+ admin alert)
globe = login('globe@eventgaruda.com')
st, v = call('GET', '/admin/uploads', admin)
call('PUT', '/admin/uploads/settings', admin, {**DEFAULTS, 'perHour': 2})
codes = [multipart('/uploads', globe, pdf(), 'r.pdf', 'application/pdf')[0] for _ in range(4)]
check('over the uploads-per-hour limit → 429', codes.count(429) >= 2 and 429 in codes[2:], codes)
st, r = multipart('/uploads', globe, pdf(), 'r.pdf', 'application/pdf')
check('429 says to try later', st == 429 and 'try again' in msg(r), (st, r))
st, n = call('GET', '/notifications', admin)
items = n if isinstance(n, list) else (n or {}).get('items', [])
check('admins alerted (security.uploads)', any(x.get('type') == 'security.uploads' for x in items), items[:3])
st, v = call('GET', '/admin/uploads', admin)
check('admin view lists the refused uploads', st == 200 and any(x['area'] == 'pictures' and 'uploads an hour' in (x['reason'] or '') for x in v['refused']), v.get('refused', [])[:3] if isinstance(v, dict) else v)
check('admin view lists agencies by storage / uploads today', st == 200 and any(t['today'] > 0 for t in v['top']), v.get('top', [])[:3] if isinstance(v, dict) else v)

# ---- storage cap per agency (admins exempt)
get = login('tickethub@eventgaruda.com')
call('PUT', '/admin/uploads/settings', admin, {**DEFAULTS, 'perHour': 0, 'perDay': 0, 'storageMb': 1})
half = pdf(pad=600_000)
st1, _ = multipart('/uploads', get, half, 'a.pdf', 'application/pdf')
st2, r = multipart('/uploads', get, half, 'b.pdf', 'application/pdf')
check('storage cap: first file fits, the second is refused (413)', st1 == 200 and st2 == 413 and 'storage' in msg(r), (st1, st2, r))
st, r = multipart('/uploads', admin, half, 'admin.pdf', 'application/pdf')
st, r = multipart('/uploads', admin, half, 'admin2.pdf', 'application/pdf')
check('admins have no storage cap', st == 200, (st, r))

# ---- who may change the settings
uid = uuid.uuid4().hex[:8]
st, m = call('POST', '/admin/team', admin, {'firstName': 'Finance', 'lastName': 'Up', 'email': f'up.fin.{uid}@m4t.test', 'phone': f'87{uid[:8].translate(str.maketrans("abcdef", "123456"))}', 'password': 'Admin@1234x', 'role': 'Finance'})
fin = login(f'up.fin.{uid}@m4t.test', 'Admin@1234x') if st == 200 else None
if fin:
    st, r = call('PUT', '/admin/uploads/settings', fin, DEFAULTS)
    check('a Finance admin cannot change upload settings (403)', st == 403, (st, r))
    st, r = call('GET', '/admin/uploads', fin)
    check('a Finance admin can view the page', st == 200, st)
else: check('Finance admin created', False, m)
st, r = call('PUT', '/admin/uploads/settings', sky, DEFAULTS)
check('an agency cannot change upload settings (403)', st == 403, st)
st, h = call('GET', '/admin/settings-hub', admin)
check('All settings card state for uploads', st == 200 and 'uploads' in h, h)

st, r = call('PUT', '/admin/uploads/settings', admin, DEFAULTS)
check('defaults put back', st == 200 and r['settings'] == {**DEFAULTS}, r)
print(f'\n{len(fails)} failed' if fails else '\nAll passed')
sys.exit(1 if fails else 0)
