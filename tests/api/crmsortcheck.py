"""CRM email sorting (owner, 28 Nov 2026: "CRM mail read need to give priority high critical, enquiry booking cancel reschedule need to separate ...
client escalation"). Emails come in through the Mailgun webhook (AI reading off, so the rules decide). Run on a normally started API with sample
data: python tests/api/crmsortcheck.py
"""
import json, sys, uuid, urllib.parse, urllib.request as u, urllib.error
from datetime import datetime, timedelta, timezone
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None, form=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    data = json.dumps(b).encode() if b is not None else None
    if form is not None: h['Content-Type'] = 'application/x-www-form-urlencoded'; data = urllib.parse.urlencode(form).encode()
    r = u.Request(B + p, method=m, data=data, headers=h)
    try:
        with u.urlopen(r, timeout=120) as res:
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
RUN = uuid.uuid4().hex[:6]
ALL = ['Basic', 'BasicPlus', 'Premium', 'PremiumPlus', 'PremiumPlusApi']
st, before = call('GET', '/admin/mail-in', admin)
st, v = call('PUT', '/admin/mail-in', admin, {'enabled': True, 'mode': 'Mailgun', 'plans': ALL, 'mailbox': '', 'imapHost': '', 'imapPort': 993, 'imapSsl': True, 'imapUser': '',
    'imapPassword': None, 'imapFolder': 'INBOX', 'inboundDomain': 'in.agency.test', 'localPart': 'enquiry', 'useAi': False, 'replyFromCrm': True})
token = v['webhookUrl'].rsplit('/', 1)[-1]
call('PUT', '/crm/mail-in', ag, {'enabled': True})
addr = call('GET', '/crm/mail-in', ag)[1]['address']
def mail(frm, subject, body, reply_to=None):
    mid = f'<{uuid.uuid4()}@mail.example.com>'
    f = {'recipient': addr, 'sender': frm, 'from': frm, 'subject': subject, 'body-plain': body, 'Message-Id': mid, 'message-headers': '[]', 'attachment-count': '0'}
    if reply_to: f['In-Reply-To'] = reply_to
    return call('POST', f'/mail-in/{token}', form=f)[1], mid
def leads(q=''): return call('GET', f'/crm/leads?{q}', ag)[1]
def lead_of(email, q='folder=all'): return next((l for l in leads(q) if l.get('contactEmail') == email), None)
def sent(who, subject, body, reply_to=None):
    email = f'{who}.{RUN}@example.com'
    r, mid = mail(f'{who.title()} <{email}>', subject, body, reply_to)
    return email, r, mid

cases = [
    ('enq', 'Goa package', 'Hi, please share a Goa package for 2 adults in January, 4 nights.', 'Enquiry', 2),
    ('book', 'Kerala plan', 'We are fine with the quote. Please go ahead and book the Kerala package.', 'Booking', 3),
    ('canc', 'Our trip', 'Sorry, we have to cancel the trip. Please cancel and tell us the refund.', 'Cancellation', 3),
    ('resc', 'Date change', 'Can we postpone the trip by two weeks? New dates please.', 'Reschedule', 3),
    ('esc', 'Very bad', 'This is the worst service. Nobody answers. I will take legal action and go to the consumer court.', 'Escalation', 4),
    ('pay', 'Payment', 'Payment done by NEFT, UTR 99887766. Please send the receipt.', 'Payment', 2),
    ('docs', 'Visa papers', 'Attached the passport copies and photographs for the visa.', 'Documents', 2),
    ('urg', 'URGENT', 'URGENT: I missed my flight, please change the date immediately.', 'Reschedule', 4),
]
got = {}
for who, subj, body, intent, prio in cases:
    email, r, mid = sent(who, f'{subj} {RUN}', body)
    l = lead_of(email)
    got[who] = (email, l, mid)
    check(f'{intent} email → {intent}, priority {prio}', r['status'] == 'New lead' and l and l['intent'] == intent and l['priority'] == prio, (r, l and (l['intent'], l['priority'], l.get('triageReason'))))

# Escalation: upset, assigned (a Manager login, else the owner), follow-up within ~15 min, the team alerted at once.
esc = got['esc'][1]
check('escalation: client upset, why shown', esc['mood'] == 'upset' and 'serious complaint' in (esc.get('triageReason') or ''), (esc['mood'], esc.get('triageReason')))
check('escalation: auto-assigned (manager or owner)', bool(esc.get('assignedTo')), esc.get('assignedTo'))
fu = datetime.fromisoformat(esc['nextFollowUpAt'].replace('Z', '')).replace(tzinfo=timezone.utc)
check('critical: follow-up within 15 minutes', fu - datetime.now(timezone.utc) <= timedelta(minutes=16), esc['nextFollowUpAt'])
nts = call('GET', '/notifications', ag)[1]
items = nts if isinstance(nts, list) else (nts or {}).get('items', [])
check('the team is alerted at once (crm.urgent)', any(n.get('type') == 'crm.urgent' for n in items), [n.get('type') for n in items[:6]])
enq = got['enq'][1]
fe = datetime.fromisoformat(enq['nextFollowUpAt'].replace('Z', '')).replace(tzinfo=timezone.utc)
check('normal: follow-up in about 2 hours', timedelta(minutes=100) <= fe - datetime.now(timezone.utc) <= timedelta(minutes=125), enq['nextFollowUpAt'])

# A thank-you is Low.
email, r, _ = sent('thx', f'Thanks {RUN}', 'Thank you!')
check('a short thank-you is Low', lead_of(email)['priority'] == 1, lead_of(email))

# Urgent folder: Critical first; type filter.
urgent = leads('folder=urgent')
ids = [x['id'] for x in urgent]
check('Urgent folder has the critical and high ones, Critical first', got['esc'][1]['id'] in ids and got['canc'][1]['id'] in ids and urgent[0]['priority'] == 4, [(x['id'], x['priority']) for x in urgent[:5]])
check('Urgent folder count', call('GET', '/crm/folders', ag)[1]['counts'].get('urgent', 0) >= 3)
canc = leads('folder=all&intent=Cancellation')
check('type filter: Cancellation lists only cancellations', canc and all(x['intent'] == 'Cancellation' for x in canc) and any(x['id'] == got['canc'][1]['id'] for x in canc), [x['intent'] for x in canc[:5]])

# Each email carries its type and priority.
st, em = call('GET', f"/crm/leads/{got['canc'][1]['id']}/emails", ag)
check('the email itself shows its type and priority', st == 200 and em and em[0].get('intent') == 'Cancellation' and em[0].get('priority') == 3, em and em[0])

# A reply that turns into a complaint raises the lead and changes its topic.
email, l, mid = got['enq']
r, _ = mail(f'Enq <{email}>', f'Re: Goa package {RUN}', 'Still waiting for your reply. Very disappointed, no response for 3 days.', mid)
l2 = lead_of(email)
check('a complaining reply: same lead becomes Escalation, High or more', r['status'] == 'Added to lead' and l2['id'] == l['id'] and l2['intent'] == 'Escalation' and l2['priority'] >= 3, (r, l2['intent'], l2['priority']))

# Booking reference in the email: linked to the booking.
st, page = call('GET', '/bookings?page=1&pageSize=5&tab=all', ag)
bk = (page or {}).get('items', [None])[0]
if bk:
    email, r, _ = sent('ref', f'Booking {RUN}', f"Please cancel booking {bk['reference']}, we can't travel.")
    l = lead_of(email)
    check('a booking reference links the lead to that booking', l and l.get('relatedBookingId') == bk['id'] and l['intent'] == 'Cancellation', (bk['reference'], l and l.get('relatedBookingId')))
else:
    check('a booking to test the reference link', False, 'no booking for Coastal')

# Changing it by hand, remembered for the sender.
email, l, _ = got['docs']
st, _ = call('POST', f"/crm/leads/{l['id']}/triage", ag, {'intent': 'Documents', 'priority': 3, 'remember': True})
check('change by hand: saved', st == 200 and lead_of(email)['priority'] == 3)
r, _ = mail(f'Docs <{email}>', f'Something else {RUN}', 'One more question about hotels in Goa.')
newer = sorted([x for x in leads('folder=all') if x.get('contactEmail') == email], key=lambda x: -x['id'])[0]
check("remembered: the sender's next email is at least High", newer['priority'] >= 3 and 'sender set' in (newer.get('triageReason') or ''), (newer['priority'], newer.get('triageReason')))
call('POST', f"/crm/leads/{newer['id']}/triage", ag, {'priority': 2, 'remember': True})

# VIP label raises one step.
email, l, mid = got['pay']
call('POST', '/crm/leads/bulk', ag, {'ids': [l['id']], 'action': 'label', 'label': 'VIP'})
r, _ = mail(f'Pay <{email}>', f'Re: Payment {RUN}', 'Sent the balance payment too, UTR 11223344.', mid)
check('VIP customer: one step higher (Payment Normal → High)', lead_of(email)['priority'] >= 3 and 'VIP' in (lead_of(email).get('triageReason') or ''), lead_of(email).get('triageReason'))

check('a read-only staff login cannot change the sorting', call('POST', f"/crm/leads/{l['id']}/triage", login('neha@eventgaruda.com'), {'priority': 1})[0] in (403, 404))

if before and isinstance(before, dict) and 'settings' in before: call('PUT', '/admin/mail-in', admin, {**before['settings'], 'imapPassword': None})
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
