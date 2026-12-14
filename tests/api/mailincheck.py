"""Email enquiries in the CRM (owner, 25 Nov 2026: "some of agent still uses the mail to communicate for enquiry"; chose a forwarding address
per agency + reply from the CRM, as an add-on: admin switch + plans + agency on / off; inbound by MP4's own mailbox, Mailgun or SendGrid).
Emails are posted to the webhook as Mailgun and SendGrid do; the mailbox (IMAP) path is checked for a clean error with a wrong server.
Run on a normally started API with demo data: python tests/api/mailincheck.py
"""
import json, sys, uuid, urllib.parse, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, form=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    data = json.dumps(b).encode() if b is not None else None
    if form is not None: h['Content-Type'] = 'application/x-www-form-urlencoded'; data = urllib.parse.urlencode(form).encode()
    r = u.Request(B + p, method=m, data=data, headers=h)
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@eventgaruda.com', 'Admin@1234'); ag = login('coastal@eventgaruda.com')
RUN = uuid.uuid4().hex[:6]  # customers differ per run, so the test can be repeated on one database
ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
def settings(**kw):
    body = {'enabled': True, 'mode': 'Mailgun', 'plans': ALL, 'mailbox': '', 'imapHost': '', 'imapPort': 993, 'imapSsl': True, 'imapUser': '', 'imapPassword': None,
            'imapFolder': 'INBOX', 'inboundDomain': 'in.agency.test', 'localPart': 'enquiry', 'useAi': True, 'replyFromCrm': True}
    body.update(kw); return call('PUT', '/admin/mail-in', admin, body)

st, v = call('GET', '/admin/mail-in', admin)
check('off by default', st == 200 and v['enabled'] is False, v)
st, r = call('GET', '/crm/mail-in', ag)
check('agency: not available while admin has it off', st == 200 and r['allowed'] is False and r['whyNot'], r)
st, r = settings(inboundDomain='')
check('switching on with Mailgun needs the inbound domain', st == 400, (st, r))
st, v = settings()
token = v['webhookUrl'].rsplit('/', 1)[-1] if st == 200 else ''
check('admin: on, Mailgun, inbound domain, a secret webhook address', st == 200 and v['enabled'] and '/api/mail-in/' in v['webhookUrl'] and len(token) >= 20 and v['exampleAddress'] == 'enquiry+abc123@in.agency.test', (st, v))

st, r = call('GET', '/crm/mail-in', ag)
addr = r.get('address')
check("agency: own address enquiry+code@in.agency.test, off until switched on", st == 200 and r['allowed'] and not r['enabled'] and addr and addr.startswith('enquiry+') and addr.endswith('@in.agency.test'), r)
def mailgun(**kw):
    f = {'recipient': addr, 'sender': f'priya.{RUN}@example.com', 'from': f'Priya Sharma <priya.{RUN}@example.com>', 'subject': 'Goa trip in December',
         'body-plain': 'Hi, we are 2 adults and 1 child looking for a 4 night Goa holiday from 20 Dec, budget around 60,000. Call me on 98450 11223.',
         'Message-Id': f'<{uuid.uuid4()}@mail.example.com>', 'message-headers': '[]', 'attachment-count': '0'}
    f.update(kw); return call('POST', f'/mail-in/{token}', form=f)
st, r = mailgun()
check('agency off: the email is not made into a lead', st == 200 and r['status'].startswith('Ignored'), (st, r))
check('a read-only staff login cannot switch it on', call('PUT', '/crm/mail-in', login('neha@eventgaruda.com'), {'enabled': True})[0] == 403)
st, r = call('PUT', '/crm/mail-in', ag, {'enabled': True})
check('agency switches its address on', st == 200 and r['enabled'], (st, r))

st, r = call('POST', '/mail-in/wrongtoken123456789012', form={'recipient': addr, 'from': 'x@example.com', 'subject': 'x', 'body-plain': 'x'})
check('a wrong webhook token is refused', st == 404, st)
mid = f'<{uuid.uuid4()}@mail.example.com>'
st, r = mailgun(**{'Message-Id': mid})
check('Mailgun email → a new lead', st == 200 and r['status'] == 'New lead', (st, r))
st, r = mailgun(**{'Message-Id': mid})
check('the same email twice is ignored', st == 200 and 'already' in r['status'], (st, r))
leads = call('GET', '/crm/leads?kind=Email', ag)[1]
lead = next((l for l in leads if l['contactEmail'] == f'priya.{RUN}@example.com'), None)
check('lead: type Email, from the customer, phone found (+91), follow-up set', lead and lead['kind'] == 'Email' and lead['contactName'] == 'Priya Sharma' and (lead['contactPhone'] or '').startswith('+91')
      and lead['nextFollowUpAt'] and lead['source'] == 'Email', lead)
check('the AI (or the subject) gives it a title', lead and len(lead['title']) > 3, lead and lead['title'])

st, sent = call('POST', f"/crm/leads/{lead['id']}/email", ag, {'to': None, 'subject': 'Re: Goa trip in December', 'body': 'Dear Priya, here is your quote: 4N Goa, 58,000. Regards'})
check('reply by email from the lead', st == 200 and sent['direction'] == 'Out' and sent['toAddress'] == f'priya.{RUN}@example.com', (st, sent))
d = call('GET', f"/crm/leads/{lead['id']}", ag)[1]
check('sending moves a new lead to Contacted and logs it', d['lead']['stage'] == 'Contacted' and any(a['type'] == 'Email' and 'Email sent' in a['text'] for a in d['activities']), d['lead']['stage'])
emails = call('GET', f"/crm/leads/{lead['id']}/emails", ag)[1]
# the customer's answer, as SendGrid parsed fields with In-Reply-To = our message
st, r = call('POST', f'/mail-in/{token}', form={'to': addr, 'from': f'Priya Sharma <priya.{RUN}@example.com>', 'subject': 'Re: Goa trip in December',
                                                 'text': 'Yes please book it.\n\nOn Tue, 25 Nov 2026, you wrote:\n> here is your quote', 'envelope': json.dumps({'to': [addr], 'from': f'priya.{RUN}@example.com'}),
                                                 'headers': f"Message-ID: <{uuid.uuid4()}@mail.example.com>\n"})
check('SendGrid email (same customer + subject) joins the same lead', st == 200 and r['status'] == 'Added to lead', (st, r))
emails = call('GET', f"/crm/leads/{lead['id']}/emails", ag)[1]
check("the lead's thread: received, sent, received", [e['direction'] for e in emails] == ['In', 'Out', 'In'], [e['direction'] for e in emails])
our_id = next(e['messageId'] for e in emails if e['direction'] == 'Out')
st, r = mailgun(**{'subject': 'Different subject, same conversation', 'body-plain': 'One more question about the hotel.', 'In-Reply-To': our_id})
emails = call('GET', f"/crm/leads/{lead['id']}/emails", ag)[1]
check('a reply with another subject still joins the lead (In-Reply-To = our email)', st == 200 and r['status'] == 'Added to lead' and len(emails) == 4, (st, r, len(emails)))

# forwarded by the agency itself: the customer is the From: inside
me = call('GET', '/auth/me', ag)[1]
own = me['email']
st, r = mailgun(**{'from': f'Coastal <{own}>', 'sender': own, 'subject': 'Fwd: Kerala honeymoon',
                   'body-plain': f'Please quote.\n\n---------- Forwarded message ---------\nFrom: Rahul Mehta <rahul.{RUN}@example.com>\nDate: Tue, 25 Nov 2026\nSubject: Kerala honeymoon\nTo: Coastal\n\nHi, honeymoon in Munnar and Alleppey, 5 nights in January for 2.'})
lead2 = next((l for l in call('GET', '/crm/leads?kind=Email', ag)[1] if l['contactEmail'] == f'rahul.{RUN}@example.com'), None)
check('an email the agency forwards: the customer inside becomes the contact', st == 200 and r['status'] == 'New lead' and lead2 and lead2['contactName'] == 'Rahul Mehta', (st, r, lead2 and lead2['contactName']))

st, r = mailgun(**{'from': 'Gmail Team <forwarding-noreply@google.com>', 'sender': 'forwarding-noreply@google.com', 'subject': '(#123) Gmail Forwarding Confirmation',
                   'body-plain': 'coastal@gmail.com has requested to automatically forward mail to your email address.\nConfirmation code: 987654321'})
recent = call('GET', '/crm/mail-in', ag)[1]['recent']
check("Gmail's forwarding confirmation is shown to the agency, not made a lead", st == 200 and r['status'] == 'Gmail forwarding confirmation' and any('987654321' in e['body'] for e in recent), (st, r))
st, r = mailgun(**{'from': 'Out of office <ooo@example.com>', 'message-headers': json.dumps([['Auto-Submitted', 'auto-replied']])})
check('automatic replies are ignored', st == 200 and r['status'] == 'Ignored: automatic reply', (st, r))
raw = f"From: Anita Rao <anita.{RUN}@example.com>\r\nTo: {addr}\r\nSubject: Dubai 5N for family\r\nMessage-ID: <{uuid.uuid4()}@ex.com>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nDubai 5 nights in March for 2 adults 2 kids. +971 50 123 4567\r\n"
st, r = call('POST', f'/mail-in/{token}', form={'email': raw, 'envelope': json.dumps({'to': [addr], 'from': f'anita.{RUN}@example.com'})})
lead3 = next((l for l in call('GET', '/crm/leads?kind=Email', ag)[1] if l['contactEmail'] == f'anita.{RUN}@example.com'), None)
check('SendGrid raw email → a new lead (phone +971 kept)', st == 200 and r['status'] == 'New lead' and lead3 and (lead3['contactPhone'] or '').startswith('+971'), (st, r, lead3 and lead3['contactPhone']))

st, r = call('POST', '/admin/mail-in/test', admin, {'agencyId': me['id'],
                                                    'fromAddress': f'test.customer.{RUN}@example.com', 'fromName': 'Test Customer', 'subject': 'Bali honeymoon', 'body': 'Bali 6N in Feb for 2'})
check('admin "Process it" test makes a lead', st == 200 and r['status'] == 'New lead', (st, r))
log = call('GET', '/admin/mail-in/log', admin)[1]
check('admin log lists what arrived and what happened', len(log) >= 6 and any(x['status'] == 'New lead' for x in log) and any(x['status'].startswith('Ignored') for x in log), len(log))

settings(plans=['Basic', 'BasicPlus', 'Premium'])
st, r = call('GET', '/crm/mail-in', ag)
check('a plan not included: the agency sees why, no address', st == 200 and not r['allowed'] and not r['address'], r)
st, r = call('POST', f"/crm/leads/{lead['id']}/email", ag, {'subject': 'x', 'body': 'hello'})
check('… and cannot send from the CRM', st == 403, (st, r))
st, r = mailgun()
check('… and emails to its address are not made into leads', st == 200 and r['status'].startswith('Ignored'), (st, r))
settings(mode='Imap', mailbox='enquiry@agency.test', imapHost='127.0.0.1', imapPort=1, imapUser='x', imapPassword='y', imapSsl=False)
st, r = call('POST', '/admin/mail-in/check', admin)
check('own mailbox with a wrong server: a clear error, nothing breaks', st == 200 and r['ok'] is False and r['message'], (st, r))
v = call('GET', '/admin/mail-in', admin)[1]
check('own mailbox: addresses are enquiry+code@ the mailbox domain', v['exampleAddress'] == 'enquiry+abc123@agency.test', v['exampleAddress'])
st, r = call('PUT', '/admin/mail-in', ag, {'enabled': False, 'mode': 'Imap'})
check('agencies cannot use the admin settings', st == 403, st)
settings(enabled=False)
call('PUT', '/crm/mail-in', ag, {'enabled': False})

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
