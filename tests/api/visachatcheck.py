"""Visa chat and assistant: chain parties only, the assistant answers status / documents / refund / express questions from the tracker,
unknown questions passed to the supplier, status changes posted in the chat with WhatsApp alerts, embassy portal number.
Run on fresh demo data: python tests/api/visachatcheck.py
"""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=40) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
def ask(t, bid, q): return call('POST', f'/chat/Visa/{bid}', t, {'body': q, 'attachmentUrl': None})


buyer = login('buyer@demo.m4t'); desert = login('desert@demo.m4t'); globe = login('globe@demo.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
items = call('GET', '/marketplace?category=Visa&pageSize=60', buyer)[1]['items']
uae = next(i for i in items if i['title'].startswith('UAE Tourist e-Visa | 30'))
st, b = call('POST', '/bookings', buyer, {'inventoryId': uae['id'], 'quantity': 2, 'travelDate': None, 'customerName': 'Ravi', 'customerPhone': '9000000040', 'notes': None, 'payDirect': True,
                                          'travellers': [{'name': 'Ravi Kumar'}, {'name': 'Mala Kumar'}], 'rate': {'optionId': 'visa', 'guided': False, 'extras': [], 'visa': {'adults': 2, 'children': 0, 'express': False}}})
bid = b['id']
apps = call('GET', f'/bookings/{bid}/visa', buyer)[1]['applications']

# ---------- Chat and assistant ----------
st, t = ask(buyer, bid, 'Visa status?')
msgs = t['messages'] if st == 200 else []
check('buyer asks in the visa chat; the assistant answers at once', st == 200 and msgs[-1]['senderRole'] == 'Bot' and msgs[-1]['senderName'] == 'Visa assistant' and 'Ravi Kumar: Documents pending' in msgs[-1]['body'] and 'expected by' in msgs[-1]['body'], msgs[-2:])
st, t = ask(buyer, bid, 'Which documents are missing?')
check('assistant lists missing documents per traveller', 'Passport' in t['messages'][-1]['body'] and 'Mala Kumar' in t['messages'][-1]['body'], t['messages'][-1])
st, t = ask(buyer, bid, 'Will I get a refund if rejected?')
check('assistant gives the refund policy', 'Embassy fee is not refunded' in t['messages'][-1]['body'], t['messages'][-1])
st, t = ask(buyer, bid, 'Can you do it urgent?')
check('assistant explains express', 'Express service' in t['messages'][-1]['body'], t['messages'][-1])
st, t = ask(buyer, bid, 'Can the hotel booking be in my wife\'s name?')
check('other questions passed to the supplier', 'passed your question to Desert Rose Tourism' in t['messages'][-1]['body'], t['messages'][-1])
n = len(t['messages'])
st, t = ask(buyer, bid, 'Thanks')
check('no assistant reply to a plain message', len(t['messages']) == n + 1 and t['messages'][-1]['senderRole'] == 'Agent', t['messages'][-1])
st, t = call('GET', f'/chat/Visa/{bid}', desert)
check('supplier reads the chat (sees buyer and assistant)', st == 200 and any(m['senderRole'] == 'Bot' for m in t['messages']) and not t['messages'][-1]['mine'], st)
check('supplier alerted about the message', any(x['title'].startswith('New message: Visa') for x in call('GET', '/notifications?take=30', desert)[1]['items']), None)
st, t = ask(desert, bid, 'Yes, any name works.')
check('supplier answers (no assistant for the supplier)', st == 200 and t['messages'][-1]['senderRole'] == 'Supplier', t['messages'][-1])
check('outsiders cannot read the visa chat', call('GET', f'/chat/Visa/{bid}', globe)[0] == 404 and ask(globe, bid, 'hi')[0] == 404, None)
check('MP4 support can join', ask(admin, bid, 'MP4 support here.')[1]['messages'][-1]['senderRole'] == 'Support', None)

# ---------- Portal number and status in the chat ----------
call('POST', f'/bookings/{bid}/confirm', desert, {'note': None, 'supplierReference': 'UAE-1', 'ticketDetails': None, 'attachmentUrl': None})
st, r = call('POST', f"/visa/applications/{apps[0]['id']}/portal-ref", buyer, {'portalRef': 'X'})
check('buyer cannot set the portal number', st == 403, st)
st, r = call('POST', f"/visa/applications/{apps[0]['id']}/portal-ref", desert, {'portalRef': 'ICP-2026-778899'})
check('supplier records the embassy portal number', st == 200, r)
st, r = call('POST', f"/visa/applications/{apps[0]['id']}/status", desert, {'status': 'Submitted', 'note': 'Applied on the ICP portal', 'expectedBy': None, 'visaNumber': None, 'courierRef': None, 'rejectionReason': None})
check('status changed to submitted', st == 200, r)
t = call('GET', f'/chat/Visa/{bid}', buyer)[1]
last = t['messages'][-1]
check('status change posted in the chat with the portal number', last['senderRole'] == 'Status' and 'Submitted to the embassy' in last['body'] and 'ICP-2026-778899' in last['body'], last)
check('buyer alerted for the step', any(x['title'] == 'United Arab Emirates visa: Submitted to the embassy' for x in call('GET', '/notifications?take=30', buyer)[1]['items']), None)
st, t = ask(buyer, bid, 'any update?')
check('assistant now shows the new status and portal number', 'Submitted to the embassy' in t['messages'][-1]['body'] and 'embassy ref ICP-2026-778899' in t['messages'][-1]['body'], t['messages'][-1])
tr = call('GET', f'/bookings/{bid}/visa', buyer)[1]
check('tracker shows the portal number', tr['applications'][0]['portalRef'] == 'ICP-2026-778899', tr['applications'][0])

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
