"""Help documents (30 Nov 2026): a PDF / Word (.docx) / text upload on Admin → Support help → Documents is read into the knowledge base (split
into parts, indexed) and used by the AI answers for the audience picked; on / off, remove, replace by the same title; .doc and scanned / empty
PDFs refused; agencies can't upload. API with Ai__Simulated=true. Usage: python tests/api/kbdoccheck.py   (M4T_API=http://127.0.0.1:5086)
"""
import io, json, os, random, sys, urllib.request, urllib.error, uuid, zipfile
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def upload(token, name, data, ctype, title='', audience='agency', keywords=''):
    b = uuid.uuid4().hex
    parts = []
    for k, v in (('title', title), ('audience', audience), ('keywords', keywords)):
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    parts.append(f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b'\r\n')
    parts.append(f'--{b}--\r\n'.encode())
    req = urllib.request.Request(API + '/api/admin/knowledge/documents', method='POST', data=b''.join(parts), headers={'Content-Type': f'multipart/form-data; boundary={b}', 'Authorization': 'Bearer ' + token})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})[1]['token']

def docx(paras):
    body = ''.join(f'<w:p>{"<w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr>" if h else ""}<w:r><w:t xml:space="preserve">{t}</w:t></w:r></w:p>' for h, t in paras)
    body += '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Zone</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Fee</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Zorbanic zone</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>INR 777</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    xml = f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('word/document.xml', xml)
    return buf.getvalue()

def pdf(lines):
    content = 'BT /F1 12 Tf 50 750 Td 16 TL ' + ' '.join(f'({l}) Tj T*' for l in lines) + ' ET'
    objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
            f'<< /Length {len(content)} >>\nstream\n{content}\nendstream', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    out = b'%PDF-1.4\n'; offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += f'{i} 0 obj\n{o}\nendobj\n'.encode()
    x = len(out)
    out += f'xref\n0 {len(objs) + 1}\n0000000000 65535 f \n'.encode() + ''.join(f'{o:010d} 00000 n \n' for o in offs).encode()
    out += f'trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode()
    return out

admin = login('admin@marketplace4travel.com', 'Admin@1234')
agency = login('test.basic@test.m4t')
tag = random.randint(1000, 9999)
title = f'Zorbanic baggage policy {tag}'

st, r = upload(admin, 'policy.docx', docx([(True, 'Zorbanic baggage rules'), (False, 'Every Zorbanic traveller may carry 23 kg in the hold and 7 kg in the cabin.'),
                                           (False, 'Extra Zorbanic baggage costs INR 450 per kilogram, paid at the counter.')]),
                   'application/vnd.openxmlformats-officedocument.wordprocessingml.document', title=title, audience='agency', keywords='zorbanic, baggage')
check('Word (.docx) upload read into the help', st == 200 and r['document']['parts'] == 1 and r['document']['characters'] > 80, (st, r))
key = r['document']['key'] if st == 200 else ''
docs = call('GET', '/admin/knowledge/documents', admin)[1]
check('listed under Documents (title, audience, file name)', any(d['key'] == key and d['audience'] == 'agency' and d['fileName'] == 'policy.docx' for d in docs), docs[:2])
st, a = call('POST', '/support-ai/ask?channel=payhelp', agency, {'question': 'How much does extra Zorbanic baggage cost per kilogram?'})
check('agency question answered from the document', st == 200 and any(title in s['title'] for s in a['sources']), a.get('sources') if isinstance(a, dict) else a)
st, t = call('POST', '/support-ai/ask?channel=payhelp', agency, {'question': 'What is the fee in the Zorbanic zone?'})
check('…a Word table is read too (Zorbanic zone fee)', st == 200 and any(title in s['title'] for s in t['sources']), t.get('sources') if isinstance(t, dict) else t)
st, p = call('POST', '/public/support-ai/ask', None, {'question': 'Zorbanic baggage kilogram hold cabin'})
check('website visitors do not see an agency-only document', st == 200 and not any(title in s['title'] for s in p['sources']), p.get('sources'))

st, r2 = upload(admin, 'guide.pdf', pdf(['Quorvex visa desk opens at 09:30 every weekday.', 'Quorvex visa files need two photos and a bank statement.']), 'application/pdf',
                title=f'Quorvex visa desk {tag}', audience='public')
check('PDF upload read into the help', st == 200 and r2['document']['characters'] > 40, (st, r2))
st, p = call('POST', '/public/support-ai/ask', None, {'question': 'When does the Quorvex visa desk open?'})
check('a public document answers website visitors', st == 200 and any('Quorvex' in s['title'] for s in p['sources']), p.get('sources'))

st, r3 = upload(admin, 'policy.docx', docx([(False, 'Every Zorbanic traveller may carry 30 kg in the hold now. Extra Zorbanic baggage costs INR 500 per kilogram.')]),
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document', title=title, audience='agency')
check('same title again = replaced (still one document)', st == 200 and sum(1 for d in call('GET', '/admin/knowledge/documents', admin)[1] if d['key'] == key) == 1, (st, r3))

long = docx([(i % 8 == 0, f'Section {i} of the long Zorbanic manual. ' + 'Policies and steps for agents. ' * 30) for i in range(60)])
st, r4 = upload(admin, 'manual.docx', long, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', title=f'Zorbanic manual {tag}', audience='admin')
check('a long document is split into parts', st == 200 and r4['document']['parts'] > 1, (st, r4))
st, r5 = upload(admin, 'desk.docx', docx([(False, f'The Zentravo{tag} lounge desk opens at 06:15 and closes at 22:40 every day.')]),
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document', title=f'Zentravo desk {tag}', audience='admin')
st, ac = call('POST', '/admin/assistant', admin, {'question': f'When does the Zentravo{tag} lounge desk open?'})
check('admin Ask chat: the help first (answers from the document, not a listing search)', st == 200 and f'Zentravo desk {tag}' in ac['text'] and not ac['products'], ac)
check('.doc refused with a hint', 'docx' in str(upload(admin, 'old.doc', b'\xd0\xcf\x11\xe0' + b'0' * 100, 'application/msword')[1]))
check('PDF without text (scan) refused', 'no text' in str(upload(admin, 'scan.pdf', pdf([]), 'application/pdf')[1]))
check('a fake PDF refused', upload(admin, 'fake.pdf', b'hello this is not a pdf at all, just words', 'application/pdf')[0] == 400)
st, _ = upload(agency, 'x.docx', docx([(False, 'nope nope nope nope nope nope nope nope nope nope')]), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
check('agencies cannot upload', st == 403, st)

check('switch off', call('PUT', f'/admin/knowledge/documents/{key}', admin, {'active': False})[0] == 200)
st, a = call('POST', '/support-ai/ask?channel=payhelp', agency, {'question': 'How much does extra Zorbanic baggage cost per kilogram?'})
check('…switched off = not used', not any(title in s['title'] for s in a['sources']), a['sources'])
for d in call('GET', '/admin/knowledge/documents', admin)[1]:
    if str(tag) in d['title']: call('DELETE', f"/admin/knowledge/documents/{d['key']}", admin)
check('remove deletes every part', not any(str(tag) in d['title'] for d in call('GET', '/admin/knowledge/documents', admin)[1]))
print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
