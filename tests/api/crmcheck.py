"""Small CRM: incoming offline requests (supplier) and outgoing requests (buyer) become leads that follow the booking (counter offer = Quoted,
confirmed = Won, rejected = Lost), logging a call moves New -> Contacted, manual leads (validation, assign, tags, follow-up, lost reason, delete),
website enquiries and orders, summary / overdue, report, CSV, and leads are private to their agency.
Run on fresh demo data: python tests/api/crmcheck.py
"""
import json, sys, urllib.request as u, urllib.error
from datetime import date, datetime, timedelta, timezone
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, raw=False):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (body if raw else json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


sky, globe, buyer, coastal = login('skyline@eventgaruda.com'), login('globe@eventgaruda.com'), login('buyer@eventgaruda.com'), login('coastal@eventgaruda.com')
items = call('GET', '/marketplace?pageSize=200', globe)[1]['items']
offline = next(i for i in items if i['title'].startswith('DEL → GOI Group Block'))
def req(t, qty=2):
    return call('POST', '/bookings', t, {'inventoryId': offline['id'], 'quantity': qty, 'customerName': 'Neha Shah', 'customerPhone': '9000000301', 'payDirect': True, 'travellers': [{'name': 'Neha Shah'}], 'rate': None})[1]
b1, b2, b3 = req(globe), req(globe, 1), req(globe, 3)
leads = call('GET', '/crm/leads', sky)[1]
l1 = next((l for l in leads if l['bookingId'] == b1['id']), None)
check('an incoming offline request becomes a lead for the supplier', l1 is not None and l1['kind'] == 'Incoming' and l1['stage'] == 'New' and l1['company'] == 'Globe Event Tickets' and l1['reference'] == b1['reference'], l1)
check('with a first follow-up set and the value', l1 and l1['nextFollowUpAt'] and l1['value'] == b1['totalAmount'], l1 and (l1['nextFollowUpAt'], l1['value']))
gl = call('GET', '/crm/leads?kind=Outgoing', globe)[1]
check('the buyer tracks it as its own outgoing request', any(l['bookingId'] == b1['id'] and l['kind'] == 'Outgoing' and l['company'].startswith('Skyline') for l in gl), [(l['title'], l['kind']) for l in gl])
st, d = call('POST', f"/crm/leads/{l1['id']}/activities", sky, {'type': 'Call', 'text': 'Called Neha: wants window seats, will pay by NEFT', 'nextFollowUpAt': (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()})
check('logging a call moves New -> Contacted and records the first reply', st == 200 and d['lead']['stage'] == 'Contacted' and d['lead']['firstResponseAt'] and d['activities'][0]['type'] == 'Stage', (st, d if st != 200 else d['lead']['stage']))
call('POST', f"/bookings/{b2['id']}/counter", sky, {'unitPrice': offline['price'] + 300, 'note': 'Only 1 seat left at this price'})
call('POST', f"/bookings/{b1['id']}/confirm", sky, {'note': None, 'supplierReference': 'PNR1', 'ticketDetails': 'Ticket PNR1', 'attachmentUrl': None})
call('POST', f"/bookings/{b3['id']}/reject", sky, {'note': 'Sold out'})
leads = {l['bookingId']: l for l in call('GET', '/crm/leads', sky)[1] if l['bookingId']}
check('counter offer moves the lead to Quoted', leads[b2['id']]['stage'] == 'Quoted', leads[b2['id']]['stage'])
check('confirmed booking = Won', leads[b1['id']]['stage'] == 'Won' and leads[b1['id']]['closedAt'], leads[b1['id']]['stage'])
check('rejected request = Lost with the reason', leads[b3['id']]['stage'] == 'Lost' and 'Rejected' in (leads[b3['id']]['lostReason'] or ''), (leads[b3['id']]['stage'], leads[b3['id']]['lostReason']))

st, r = call('POST', '/crm/leads', sky, {'title': 'Walk-in', 'destination': 'Bali'})
check('a manual lead needs a name or phone', st == 400, (st, r))
st, d = call('POST', '/crm/leads', sky, {'contactName': 'Rahul Verma', 'contactPhone': '9811122233', 'destination': 'Bali', 'pax': 2, 'value': 120000, 'currency': 'INR', 'priority': 3,
                                          'tags': ['Honeymoon', 'Hot'], 'source': 'Walk-in', 'assignedTo': 'Meena'})
m = d['lead'] if st == 200 else {}
check('manual lead added with a title made from the details', st == 200 and m['kind'] == 'Manual' and 'Bali' in m['title'] and m['tags'] == ['Honeymoon', 'Hot'] and m['assignedTo'] == 'Meena' and m['priority'] == 3, (st, m))
past = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
st, d = call('PUT', f"/crm/leads/{m['id']}", sky, {**{k: m[k] for k in ['title', 'contactName', 'contactPhone', 'destination', 'pax', 'value', 'currency', 'priority', 'tags', 'source']}, 'assignedTo': 'Arjun', 'nextFollowUpAt': past})
check('reassigned and a follow-up set: logged, and shown overdue', st == 200 and d['lead']['assignedTo'] == 'Arjun' and d['lead']['overdue'] and any('Assigned to Arjun' in a['text'] for a in d['activities']), (st, d if st != 200 else d['lead']))
st, sm = call('GET', '/crm/summary', sky)
check('summary counts the overdue follow-up', st == 200 and sm['overdue'] >= 1, sm)
st, r = call('POST', f"/crm/leads/{m['id']}/stage", sky, {'stage': 'Lost', 'lostReason': ''})
check('lost needs a reason', st == 400, (st, r))
st, d = call('POST', f"/crm/leads/{m['id']}/stage", sky, {'stage': 'Lost', 'lostReason': 'Price too high'})
check('lead marked lost with the reason, follow-up cleared', st == 200 and d['lead']['stage'] == 'Lost' and d['lead']['lostReason'] == 'Price too high' and not d['lead']['nextFollowUpAt'], (st, d if st != 200 else d['lead']))
st, _ = call('GET', f"/crm/leads/{m['id']}", coastal)
check("another agency can't open the lead", st == 404, st)
st, r = call('DELETE', f"/crm/leads/{l1['id']}", sky)
check('a request lead cannot be deleted (only manual ones)', st == 400, (st, r))

st, r = call('POST', '/sites/wanderlust/enquiry', None, {'name': 'Meera Iyer', 'phone': '9876500222', 'destination': 'Kashmir', 'pax': 4, 'message': 'Family trip in May, 4-star hotels'})
check('website enquiry accepted', st == 200, (st, r))
st, r = call('POST', '/sites/wanderlust/enquiry', None, {'name': 'X'})
check('an enquiry needs a phone or email', st == 400, (st, r))
wl = call('GET', '/crm/leads?kind=Website', buyer)[1]
check("the enquiry is a website lead for the site owner (Wanderlust)", any(l['source'] == 'Website enquiry' and l['contactName'] == 'Meera Iyer' and l['pax'] == 4 for l in wl), [(l['title'], l['source']) for l in wl])
notes = call('GET', '/notifications', buyer)[1]
items_n = notes.get('items', notes) if isinstance(notes, dict) else notes
check('the site owner is alerted', any('Meera Iyer' in (n.get('message') or n.get('body') or '') for n in items_n), [n.get('title') for n in items_n][:5])
cat = call('GET', '/sites/wanderlust/catalog')[1]
it = next(x for x in cat if x['price'] > 0)
st, o = call('POST', '/sites/wanderlust/orders', None, {'inventoryId': it['id'], 'quantity': 1, 'travellers': [{'name': 'Arjun K'}], 'customerName': 'Arjun K', 'customerEmail': 'arjun@example.com', 'customerPhone': '9876500333'})
wl = call('GET', '/crm/leads?kind=Website', buyer)[1]
check('a website order becomes a website lead too', st == 200 and any(l['reference'] == o['reference'] for l in wl), (st, [l['reference'] for l in wl]))

st, rep = call('GET', '/crm/report?days=90', sky)
check('report: totals, won / lost, conversion, lost reasons, by source', st == 200 and rep['won'] >= 1 and rep['lost'] >= 2 and rep['conversion'] > 0 and 'Price too high' in rep['lostReasons'] and any(s['key'] == 'Walk-in' for s in rep['bySource']), rep)
st, csv = call('GET', '/crm/leads.csv', sky, raw=True)
check('CSV export', st == 200 and b'Kind,Stage,Title' in csv, st)

# Admin "Fill CRM sample data" (test servers): enquiries for the test agencies, once
adm = login('admin@eventgaruda.com', 'Admin@1234')
st, r = call('POST', '/admin/crm-sample', login('coastal@eventgaruda.com'))
check('only admin can fill CRM sample data', st == 403, st)
before = call('GET', '/crm/summary', login('coastal@eventgaruda.com'))[1]['open']
st, r = call('POST', '/admin/crm-sample', adm)
check('CRM sample data added for the test agencies', st == 200 and 'enquiries' in r['done'][0], (st, r))
st, rep = call('GET', '/crm/report?days=90', login('coastal@eventgaruda.com'))
check('a test agency now has open, won and lost enquiries from many sources', rep['open'] >= before + 8 and rep['won'] >= 3 and rep['lost'] >= 2 and len(rep['bySource']) >= 5 and rep['overdue'] >= 1, rep)
st, r = call('POST', '/admin/crm-sample', adm)
check('only once per database', st == 400, st)

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
