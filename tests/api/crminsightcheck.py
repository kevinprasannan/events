"""CRM "About this customer" + auto-fill (owner, 27 Nov 2026: "one lead came: if the agency already contacted or already sales with us or marketplace good
customer or both ... show MP4 enquiry → booking ratio ... CRM fill the basic details ... auto fill customer data"; chose own history + an MP4 summary
without names for registered agencies, new leads filled by themselves, Save to my customers (also when won), Book for this customer (browser only)).
Run on a normally started API with demo data: python tests/api/crminsightcheck.py
"""
import json, sys, uuid, urllib.parse, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None, form=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    data = json.dumps(b).encode() if b is not None else None
    if form is not None: h['Content-Type'] = 'application/x-www-form-urlencoded'; data = urllib.parse.urlencode(form).encode()
    r = u.Request(B + p, method=m, data=data, headers=h)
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

admin = login('admin@eventgaruda.com', 'Admin@1234'); sky = login('skyline@eventgaruda.com')
RUN = uuid.uuid4().hex[:6]
ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
v = call('PUT', '/admin/mail-in', admin, {'enabled': True, 'mode': 'Mailgun', 'plans': ALL, 'mailbox': '', 'imapHost': '', 'imapPort': 993, 'imapSsl': True, 'imapUser': '',
    'imapPassword': None, 'imapFolder': 'INBOX', 'inboundDomain': 'in.agency.test', 'localPart': 'enquiry', 'useAi': False, 'replyFromCrm': True})[1]
token = v['webhookUrl'].rsplit('/', 1)[-1]
call('PUT', '/crm/mail-in', sky, {'enabled': True})
addr = call('GET', '/crm/mail-in', sky)[1]['address']
def mail(frm, subject, body):
    return call('POST', f'/mail-in/{token}', form={'recipient': addr, 'sender': frm, 'from': frm, 'subject': subject, 'body-plain': body,
        'Message-Id': f'<{uuid.uuid4()}@mail.example.com>', 'message-headers': '[]', 'attachment-count': '0'})[1]
def lead_by(email): return next((l for l in call('GET', '/crm/leads', sky)[1] if l.get('contactEmail') == email), None)

# ---- 1. A saved customer writes from a bare address: name + mobile filled in ----
cust = f'anita.{RUN}@example.com'
st, c = call('POST', '/customers', sky, {'name': 'Anita Desai', 'phone': '+91 98450 7' + RUN[:4].translate(str.maketrans('abcdef', '123456')), 'email': cust, 'travellers': [{'name': 'Anita Desai', 'age': 34, 'gender': 'F'}, {'name': 'Rohan Desai', 'age': 36, 'gender': 'M'}]})
check('saved customer added', st == 200, (st, c))
r = mail(cust, 'Goa in March', 'Hi, 2 adults to Goa in March please.')
l = lead_by(cust)
check('email lead: name and mobile filled from My customers', l and l['contactName'] == 'Anita Desai' and l.get('contactPhone'), l)
st, d = call('GET', f"/crm/leads/{l['id']}", sky)
check('the lead says what was filled', any('Filled from your customer data' in a['text'] for a in d['activities']), [a['text'] for a in d['activities']][:4])
st, x = call('GET', f"/crm/leads/{l['id']}/insight", sky)
check('insight: already in My customers, "Known"/"New" level, no MP4 part', st == 200 and x['own']['savedCustomerId'] and x['mp4'] is None and x['level'], (st, x))

# ---- 2. A registered MP4 agency writes (Globe Travels = globe@eventgaruda.com): company, name, mobile filled + MP4 summary without names ----
globe_me = call('GET', '/auth/me', login('globe@eventgaruda.com'))[1]
r = mail(f'{globe_me["email"]}', 'Need Dubai hotel rates', 'Please share Dubai hotel rates for 3 rooms next month.')
gl = lead_by(globe_me['email'].lower())
check('agency email: company + name + mobile from its MP4 profile', gl and gl['company'] == globe_me['agencyName'] and gl.get('contactPhone') and gl['contactName'], gl)
st, x = call('GET', f"/crm/leads/{gl['id']}/insight", sky)
mp4 = x.get('mp4') if st == 200 else None
check('insight: MP4 summary with enquiry → booking ratio fields', mp4 and mp4['agency'] == globe_me['agencyName'] and 'enquiryToBooking' in mp4 and mp4['requests12m'] >= 0 and mp4['plan'], x)
check('insight: own history with that agency (sales to them, handshake)', x['own']['salesToThem'] is not None and isinstance(x['good'], list), x['own'])
text = json.dumps(x)
others = [a['agencyName'] for a in []]
check('insight never names other agencies or suppliers', all(k not in text for k in ['Coastal', 'Himalaya', 'Desert Rose', 'Liberty']), text[:400])
check('an agency only sees insight for its own leads', call('GET', f"/crm/leads/{gl['id']}/insight", login('coastal@eventgaruda.com'))[0] == 404)

# ---- 3. Manual lead with only an email of a past booking customer: Fill button / Save to my customers / won = saved ----
st, nl = call('POST', '/crm/leads', sky, {'title': f'Walk-in {RUN}', 'contactName': None, 'contactPhone': '+91 90000 1' + str(abs(hash(RUN)) % 10000).zfill(4), 'contactEmail': f'new.{RUN}@example.com', 'source': 'Walk-in'})
check('manual lead created', st == 200, (st, nl))
lid = nl['lead']['id']
st, f = call('POST', f'/crm/leads/{lid}/autofill', sky)
check('autofill with nothing known says so', st == 200 and f['filled'] == [] and 'Nothing to fill' in f['message'], f)
st, sc = call('POST', f'/crm/leads/{lid}/save-customer', sky)
check('save to my customers', st == 200 and sc['customerId'], (st, sc))
st, x = call('GET', f'/crm/leads/{lid}/insight', sky)
check('insight now shows it saved', x['own']['savedCustomerId'] == sc['customerId'], x['own'])
st, nl2 = call('POST', '/crm/leads', sky, {'title': f'Won {RUN}', 'contactName': 'Kiran Rao', 'contactPhone': '+91 90000 2' + str(abs(hash(RUN + 'x')) % 10000).zfill(4), 'contactEmail': f'kiran.{RUN}@example.com', 'source': 'Phone'})
call('POST', f"/crm/leads/{nl2['lead']['id']}/stage", sky, {'stage': 'Won'})
found = call('GET', f'/customers?q=kiran.{RUN}', sky)[1]
check('a won lead is saved to My customers by itself', found and found[0]['name'] == 'Kiran Rao', found)

# ---- 4. A second enquiry from the same customer: earlier enquiry counted, returning level after a win ----
r = mail(f'Kiran Rao <kiran.{RUN}@example.com>', 'Another trip', 'Now Kerala for 4.')
kl = next(l for l in call('GET', '/crm/leads', sky)[1] if l.get('contactEmail') == f'kiran.{RUN}@example.com' and l['kind'] == 'Email')
st, x = call('GET', f"/crm/leads/{kl['id']}/insight", sky)
check('returning customer: earlier enquiry won counted', st == 200 and x['own']['otherLeads'] >= 1 and x['own']['won'] >= 1 and x['level'] == 'Returning customer' and any('Won' in g for g in x['good']), x)
check('mobile filled from the earlier lead / customer', kl.get('contactPhone'), kl)

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
