"""Security fixes of 27 Nov 2026 (code audit): CSV cells formula-safe, the email-enquiry address no longer carries the join code (old
+{referral code} addresses still accepted), "Switch to agency" can't change payment / email / WhatsApp / supplier logins, simulated suppliers
never sold for MP4's real money, Google place suggestions rate-limited, Staff SLA hand-over limited to product requests that reached the
agency, stronger password rule. Run on a normally started Development API with sample data:
    python tests/api/securityfixcheck.py                       (API=http://127.0.0.1:5108 for another port)
The "simulated supplier hidden" part needs a second copy started with Suppliers__AllowSimulatedPaid=false (Airssist__Simulated=true):
    API2=http://127.0.0.1:5109 python tests/api/securityfixcheck.py      (skipped when API2 is not given)"""
import json, os, sys, uuid, random, datetime, urllib.request as u, urllib.error, urllib.parse
sys.stdout.reconfigure(encoding='utf-8')
BASE = os.environ.get('API', 'http://127.0.0.1:5082')
fails = []

def call(m, p, t=None, b=None, raw=False, form=None, base=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    data = json.dumps(b).encode() if b is not None else None
    if form is not None:
        data = urllib.parse.urlencode(form).encode(); h['Content-Type'] = 'application/x-www-form-urlencoded'
    r = u.Request((base or BASE) + '/api' + p, method=m, data=data, headers=h)
    try:
        with u.urlopen(r, timeout=90) as res:
            body = res.read()
            if raw: return res.status, body.decode('utf-8-sig', 'replace')
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, body.decode('utf-8', 'replace')
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]

def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)

def login(i, pw='Demo@1234', base=None): return call('POST', '/auth/login', b={'identifier': i, 'password': pw}, base=base)[1]['token']

admin = login('admin@eventgaruda.com', 'Admin@1234')
coastal = login('coastal@eventgaruda.com'); skyline = login('skyline@eventgaruda.com'); globe = login('globe@eventgaruda.com')
RUN = uuid.uuid4().hex[:6]
today = datetime.date.today().isoformat()

# ---------------- 1. CSV formula injection ----------------
st, lead = call('POST', '/crm/leads', coastal, {'title': f'=HYPERLINK("http://evil.example","x") {RUN}', 'contactName': '@SUM(1+1)', 'contactPhone': '+91 90000 22222',
                                                'source': 'Phone', 'currency': 'INR', 'priority': 2, 'tags': []})
check('CRM lead with formula-looking text saved', st == 200, (st, lead))
st, csv = call('GET', '/crm/leads.csv', coastal, raw=True)
row = next((l for l in csv.splitlines() if RUN in l), '')
check('CRM CSV: formula cells start with a quote mark', st == 200 and "'=HYPERLINK" in row and "'@SUM" in row, row[:200])
st, v = call('POST', '/accounts/vouchers', skyline, {'date': today, 'kind': 'Expense', 'narration': f'=1+2 {RUN}', 'currency': 'INR', 'reference': f'+CMD{RUN}',
                                                     'lines': [{'account': '5310', 'debit': 10, 'credit': 0, 'partyName': '-Landlord'}, {'account': '1010', 'debit': 0, 'credit': 10, 'partyName': None}]})
check('voucher with formula-looking narration saved', st == 200, (st, v))
far = (datetime.date.today() + datetime.timedelta(days=400)).isoformat()
for fmt in ('csv', 'zoho', 'quickbooks'):
    st, body = call('GET', f'/accounts/export/{fmt}?currency=INR&from=2020-01-01&to={far}', skyline, raw=True)
    lines = [l for l in body.splitlines() if RUN in l]
    bad = [l for l in lines if any(c in l for c in (f',=1+2 {RUN}', f',+CMD{RUN}', ',-Landlord', f'"=1+2 {RUN}'))]
    check(f'accounts {fmt} export: formula cells escaped', st == 200 and lines and not bad and f"'=1+2 {RUN}" in ''.join(lines), (st, lines[:2]))
if st == 200 and v: call('DELETE', f"/accounts/vouchers/{v['id']}", skyline)
st, body = call('GET', '/accounts/export/csv?currency=INR&from=2020-01-01&to=' + far, skyline, raw=True)
check('negative / plain numbers are not prefixed', "'-" not in ''.join(l for l in body.splitlines() if 'Landlord' not in l), body[:200])

# ---------------- 2. Email-enquiry address: own token, old address still works ----------------
ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
st, ms = call('PUT', '/admin/mail-in', admin, {'enabled': True, 'mode': 'Mailgun', 'plans': ALL, 'mailbox': '', 'imapHost': '', 'imapPort': 993, 'imapSsl': True, 'imapUser': '',
                                              'imapPassword': None, 'imapFolder': 'INBOX', 'inboundDomain': 'in.agency.test', 'localPart': 'enquiry', 'useAi': False, 'replyFromCrm': True})
hook = ms['webhookUrl'].rsplit('/', 1)[-1] if st == 200 else ''
me = call('GET', '/auth/me', coastal)[1]
call('PUT', '/crm/mail-in', coastal, {'enabled': True})
st, mi = call('GET', '/crm/mail-in', coastal)
addr = (mi or {}).get('address') or ''
code = (me.get('referralCode') or '').lower()
check('enquiry address has its own token, not the join / referral code', st == 200 and addr.startswith('enquiry+') and code and code not in addr, (addr, code))
st2, mi2 = call('GET', '/crm/mail-in', coastal)
check('the token stays the same', mi2.get('address') == addr, (addr, mi2.get('address')))
def mailgun(to, subj):
    return call('POST', f'/mail-in/{hook}', form={'recipient': to, 'sender': f'c.{RUN}@example.com', 'from': f'Client <c.{RUN}@example.com>', 'subject': subj,
                                                 'body-plain': 'Need Goa 3 nights for 2 adults.', 'Message-Id': f'<{uuid.uuid4()}@ex.com>', 'message-headers': '[]', 'attachment-count': '0'})
st, r = mailgun(addr, f'New token {RUN}')
check('email to the new address becomes a lead', st == 200 and r['status'] in ('New lead', 'Added to lead'), (st, r))
st, r = mailgun(f'enquiry+{code}@in.agency.test', f'Old address {RUN}')
check('email to the old +referral-code address is still accepted', st == 200 and r['status'] in ('New lead', 'Added to lead'), (st, r))
if code:
    st, j = call('GET', f'/join/{code.upper()}')
    check('(the referral code is still the join code, so keeping it out of replies matters)', st in (200, 404), st)
call('PUT', '/crm/mail-in', coastal, {'enabled': False})  # leave it as mailincheck.py expects
call('PUT', '/admin/mail-in', admin, {**{'enabled': False, 'mode': 'Mailgun', 'plans': ALL, 'mailbox': '', 'imapHost': '', 'imapPort': 993, 'imapSsl': True, 'imapUser': '',
                                       'imapPassword': None, 'imapFolder': 'INBOX', 'inboundDomain': 'in.agency.test', 'localPart': 'enquiry', 'useAi': False, 'replyFromCrm': True}})

# ---------------- 3. Switch to agency: no payment / email / WhatsApp / supplier-login changes ----------------
ags = call('GET', '/admin/switch/agencies', admin)[1]
sky = next(a for a in ags if a['agencyName'].startswith('Skyline'))
st, sw = call('POST', f"/admin/switch/{sky['id']}", admin)
t = sw['token'] if st == 200 else ''
check('Super admin switched into Skyline', st == 200, (st, sw))
st, r = call('PUT', '/account/payments/link', t, {'link': 'https://evil.example/pay'})
check('switched: payment link refused', st == 403, (st, r))
st, r = call('POST', '/account/payments/gateways', t, {'provider': 'Razorpay', 'keyId': 'rzp_test_x', 'keySecret': 'y', 'label': 'x'})
check('switched: connecting a gateway refused', st == 403, (st, r))
st, r = call('PUT', '/account/email', t, {'host': 'smtp.evil.example', 'port': 587, 'ssl': True, 'username': 'x', 'password': 'y', 'fromAddress': 'x@evil.example', 'fromName': 'x', 'enabled': True})
check('switched: agency email account refused', st == 403, (st, r))
st, r = call('PUT', '/account/whatsapp', t, {'on': False, 'mode': 'Own', 'groups': [], 'phone': None, 'provider': 'Nexa', 'baseUrl': 'https://wa.evil.example', 'apiKey': 'k', 'alertTemplate': 'mp4_alert', 'alertVars': 3})
check('switched: own WhatsApp account refused', st == 403, (st, r))
st, r = call('POST', '/supplier-apis', t, {'type': 'AIRSSIST', 'name': 'x', 'environment': 'Test', 'login': '', 'secret': 'k', 'ipAddress': None, 'inventoryType': 0})
check('switched: new supplier API login refused', st == 403, (st, r))
conns = call('GET', '/supplier-apis', skyline)[1] or []
if conns:
    c = conns[0]
    st, r = call('PUT', f"/supplier-apis/{c['id']}", t, {'type': c['type'], 'name': c['name'], 'environment': c.get('environment', 'Test'), 'login': c.get('login', ''), 'secret': 'new-secret', 'ipAddress': None, 'inventoryType': 0})
    check('switched: changing a supplier password refused', st == 403, (st, r))
st, r = call('PUT', '/account/payments/link', skyline, {'link': 'https://pay.example/skyline'})
check('the agency itself may still change its payment link', st == 200, (st, r))
st, logs = call('GET', '/admin/audit?severity=Critical&pageSize=50', admin)
check('payment-link change is a Critical audit entry', st == 200 and any(x.get('severity') == 'Critical' for x in (logs or {}).get('items', [])), (st, str(logs)[:300]))

# ---------------- 4. Simulated supplier + MP4 money (second copy with Suppliers__AllowSimulatedPaid=false) ----------------
B2 = os.environ.get('API2')
if B2:
    a2 = login('admin@eventgaruda.com', 'Admin@1234', base=B2)
    s = call('GET', '/admin/supplier-apis/settings', a2, base=B2)[1]
    s['enabled'] = True
    for ty in s['types']:
        if ty['code'] == 'AIRSSIST': ty['enabled'] = True
    call('PUT', '/admin/supplier-apis/settings', a2, s, base=B2)
    st, m = call('PUT', '/admin/airport/mp4', a2, {'enabled': True, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 100, 'key': 'k-0001'}, base=B2)
    check('MP4 account on a simulated Airssist without permission: status says hidden', st == 200 and m['simulated'] and 'Hidden' in m['status'], (st, m))
    g2 = login('globe@eventgaruda.com', base=B2)
    date = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
    st, r = call('POST', '/airport/search', g2, {'serviceType': 'Arrival', 'airport': 'Dubai (DXB)', 'terminal': '3', 'date': date, 'time': '05:40', 'adults': 2, 'children': 0, 'infants': 0, 'bags': 1}, base=B2)
    check('... and its packages are not offered to agencies', st == 200 and not any(o['mp4'] for o in r.get('live', [])), (st, str(r)[:300]))
    call('PUT', '/admin/airport/mp4', a2, {'enabled': False, 'environment': 'Test', 'marginPercent': 10, 'marginFixed': 100}, base=B2)
else:
    print('SKIP simulated-supplier check (set API2 to a copy started with Suppliers__AllowSimulatedPaid=false)')

# ---------------- 5. Low items ----------------
codes = [call('GET', '/places/google?q=dub')[0] for _ in range(70)]
check('Google place suggestions are rate-limited per IP (429 after 60 a minute)', 429 in codes and codes[0] == 200, codes[-5:])
prs = call('GET', '/admin/product-requests', admin)[1] or []
gid = call('GET', '/auth/me', globe)[1]['id']
other = next((p for p in prs if p.get('buyerId') != gid), None)
if other:
    st, r = call('POST', '/staff-sla/handover', globe, {'kind': 'preq', 'itemId': other['id'], 'toStaffId': 0, 'reason': 'Taking this one over for the customer'})
    check('Staff SLA: a product request that never reached the agency can\'t be handed over', st in (403, 404), (st, r))
else:
    check('a product request exists for the hand-over check', False, len(prs))

def register(pw, email=None, phone=None):
    n = random.randint(10_000_000, 99_999_999)
    return call('POST', '/auth/register', b={'businessType': 'Agency', 'interest': {'wants': 'buy'}, 'title': 'Mr.', 'firstName': 'Pw', 'lastName': 'Test', 'agencyName': f'Pw Travels {n}', 'email': email or f'pw{n}@example.com',
                                            'phone': phone or f'+91 9{n}1', 'password': pw, 'city': 'Kochi', 'country': 'India', 'gstNumber': None, 'referralCode': None,
                                            'marketCode': 'IN', 'heardFrom': 'Other', 'heardFromText': 'test'})
st, r = register('short1')
check('password: under 8 characters refused', st == 400, (st, r))
st, r = register('password123')
check('password: a common password refused', st == 400 and 'common' in json.dumps(r), (st, r))
n = random.randint(10_000_000, 99_999_999)
st, r = register(f'pwmail{n}@example.com', email=f'pwmail{n}@example.com')
check('password: the email address refused', st == 400 and 'email' in json.dumps(r).lower(), (st, r))
st, r = register(f'9{n}1', phone=f'+91 9{n}1')
check('password: the mobile number refused', st == 400 and 'mobile' in json.dumps(r).lower(), (st, r))
st, r = register(f'Trip-{RUN}-Goa')
check('password: a normal 8+ character password accepted', st in (200, 201, 202), (st, r))  # 202 = check your email (28 Nov 2026)
check('existing passwords still log in (Demo@1234)', bool(login('buyer@eventgaruda.com')))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
