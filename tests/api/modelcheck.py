"""The whole business model end to end with ONE new listing from one seller (Skyline, Premium Plus API):
publish -> 4 prices (Mine / My agent / Handshake / Open) -> known buyer books on handshake credit (instant) -> unknown buyer sends a request,
supplier confirms and issues the ticket -> seller's in-house booking -> an agency website order (Wanderlust's site, supplier stock booked on credit)
-> the seller's partner API order -> a resale chain (Coastal resells, a stranger buys, Coastal buys from Skyline) -> stock held only at the original listing.
Run on fresh demo data: python tests/api/modelcheck.py
"""
import evkit as ev
import json, sys, urllib.request as u, urllib.error
from datetime import date, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


def call(m, p, t=None, b=None, h=None):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                  headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **(h or {})})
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


def step(t): print(f'\n--- {t}')
def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


sky, known, stranger, coastal = login('skyline@eventgaruda.com'), login('buyer@eventgaruda.com'), login('globe@eventgaruda.com'), login('coastal@eventgaruda.com')
d = date.today()

step('1. The seller publishes one listing to the Marketplace, with a price for each kind of buyer')
st, inv = call('POST', '/inventory', sky, {
    'category': 'Event', 'title': 'MODEL CHECK - Dubai rooftop jazz night', 'description': 'Model check listing: one show, a standing floor of 30.',
    'origin': '', 'destination': '', 'startDate': None, 'endDate': None,
    'totalQuantity': 1, 'unit': 'ticket', 'currency': 'INR', 'netPrice': 0, 'visibility': 'Marketplace', 'bookingMode': 'Online', 'apiDistribution': True,
    'attributes': {}, 'images': [], 'gstPercent': 0, 'useRateCalendar': False,
    'event': {'eventType': 'Concert', 'organiser': 'Skyline Live', 'venueName': 'Sky Terrace', 'city': 'Dubai', 'venueKind': 'Open ground',
              'sections': [{'id': 'F', 'name': 'Floor', 'kind': 'Standing', 'x': 10, 'y': 10, 'w': 80, 'h': 60, 'price': 1000, 'capacity': 30}],
              'shows': [{'id': '', 'start': f'{(d + timedelta(days=25)).isoformat()}T20:00'}], 'maxPerOrder': 10, 'holdMinutes': 10},
    'agentMarkupType': 'Fixed', 'agentMarkup': 100, 'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 200, 'openMarkupType': 'Fixed', 'openMarkup': 300,
    'allMarkets': True, 'markets': [], 'allowResale': True, 'allowPartnerChannels': True})
check('listing published', st in (200, 201), (st, inv))
iid = inv['id']
show = ev.event_of(sky, iid)['shows'][0]; DAY = show['start'][:10]
def R(n): return {'optionId': 'event', 'guided': False, 'extras': [], 'event': {'showId': show['id'], 'seats': [], 'standing': {'F': n}}}
check('four prices: Mine 1000 / My agent 1100 / Handshake 1200 / Open 1300', inv['prices'] == {'mine': 1000, 'myAgent': 1100, 'handshake': 1200, 'open': 1300}, inv['prices'])

step('2. Who sees which price')
st, k = call('GET', f'/marketplace/{iid}', known)
check('known buyer (Wanderlust, handshake) sees the Handshake price 1200, instant on credit', st == 200 and k['price'] == 1200 and k['access'] == 'connected' and k['priceTier'] == 'Handshake', (st, k.get('price'), k.get('access'), k.get('priceTier')))
st, s = call('GET', f'/marketplace/{iid}', stranger)
check('unknown buyer (Globe Event Tickets, no handshake) sees the Open price 1300 and can send a request', st == 200 and s['price'] == 1300 and s['priceTier'] == 'Open' and s['canRequest'], (st, s.get('price'), s.get('priceTier'), s.get('canRequest')))

step('3. Known buyer books: confirmed at once on the handshake credit account')
conn = next(c for c in call('GET', '/connections?role=suppliers', known)[1] if c['seller']['agencyName'].startswith('Skyline'))
st, b1 = call('POST', '/bookings', known, {'inventoryId': iid, 'quantity': 2, 'travelDate': DAY, 'customerName': 'Asha Rao', 'customerPhone': '9000000101',
                                           'payDirect': False, 'travellers': [{'name': 'Asha Rao'}, {'name': 'Vikram Rao'}], 'rate': R(2)})
check('booking confirmed instantly, paid on credit, 2 x 1200', st == 200 and b1['status'] == 'Confirmed' and b1['paymentMethod'] == 'Credit' and b1['totalAmount'] == 2400, (st, b1 if st != 200 else (b1['status'], b1['paymentMethod'], b1['totalAmount'])))
conn2 = next(c for c in call('GET', '/connections?role=suppliers', known)[1] if c['id'] == conn['id'])
check('the credit used on the handshake went up by 2400', abs(conn2['creditUsed'] - conn['creditUsed'] - 2400) < 0.01, (conn['creditUsed'], conn2['creditUsed']))

step('4. Unknown buyer sends a request: the supplier confirms and issues the ticket')
st, b2 = call('POST', '/bookings', stranger, {'inventoryId': iid, 'quantity': 1, 'travelDate': DAY, 'customerName': 'Neha Shah', 'customerPhone': '9000000102',
                                              'payDirect': True, 'travellers': [{'name': 'Neha Shah'}], 'rate': R(1)})
check('request waits for the supplier, payment agreed separately, at the Open price 1300', st == 200 and b2['status'] == 'Pending' and b2['paymentMethod'] == 'Direct' and b2['totalAmount'] == 1300, (st, b2 if st != 200 else (b2['status'], b2['paymentMethod'], b2['totalAmount'])))
st, c2 = call('POST', f"/bookings/{b2['id']}/confirm", sky, {'note': 'Gates open 19:30', 'supplierReference': 'DSF-7781', 'ticketDetails': 'Voucher DSF-7781, gates open 19:30', 'attachmentUrl': None})
st2, b2v = call('GET', f"/bookings/{b2['id']}", stranger)
check('supplier confirmed; the buyer sees the ticket / voucher', st == 200 and b2v['status'] == 'Confirmed' and b2v['supplierReference'] == 'DSF-7781' and 'Voucher' in (b2v['ticketDetails'] or ''), (st, b2v.get('status'), b2v.get('supplierReference')))

step('5. The seller books its own stock in-house (walk-in customer) at its own price')
st, b3 = call('POST', '/bookings', sky, {'inventoryId': iid, 'quantity': 1, 'travelDate': DAY, 'customerName': 'Walk-in guest', 'customerPhone': '9000000103',
                                         'payDirect': False, 'travellers': [{'name': 'Walk-in guest'}], 'rate': R(1)})
check('in-house booking at Mine 1000, confirmed', st == 200 and b3['source'] == 'InHouse' and b3['totalAmount'] == 1000 and b3['status'] == 'Confirmed', (st, b3 if st != 200 else (b3['source'], b3['totalAmount'], b3['status'])))

step("6. Beyond the Marketplace: a traveller books on an agency's own website (Wanderlust's site shows Skyline's stock)")
st, cat = call('GET', '/sites/wanderlust/catalog')
item = next((x for x in (cat or []) if x['id'] == iid), None) if st == 200 else None
check("the supplier's listing is on Wanderlust's website (supplier allowed partner portals)", item is not None, (st, [x['title'] for x in (cat or [])][:5]))
if item:
    check('website price = Wanderlust\'s cost (Handshake 1200) + its website markup', item['price'] > 1200, item['price'])
    st, o = call('POST', '/sites/wanderlust/orders', None, {'inventoryId': iid, 'quantity': 1, 'travelDate': DAY,
                                                             'travellers': [{'name': 'Meera Iyer'}], 'customerName': 'Meera Iyer', 'customerEmail': 'meera@example.com', 'customerPhone': '9876500111', 'rate': R(1)})
    check('traveller order placed and confirmed (Wanderlust automatically booked Skyline on credit)', st == 200 and o['status'] == 'Confirmed', (st, o))
    sales = call('GET', '/bookings?scope=sales&pageSize=100', sky)[1]
    rows = sales['items'] if isinstance(sales, dict) else sales
    check("Skyline sees Wanderlust's purchase behind the website order", any(r['inventoryId'] == iid and r['buyer']['agencyName'].startswith('Wanderlust') and r['quantity'] == 1 and r['paymentMethod'] == 'Credit' for r in rows),
          [(r['buyer']['agencyName'], r['quantity'], r['paymentMethod']) for r in rows if r['inventoryId'] == iid])

step("7. Beyond the Marketplace: another platform books through Skyline's own partner API")
K = {'X-Api-Key': 'm4tp_demo_skyline_partner_key_0001'}
st, pc = call('GET', '/v2/partner/catalog', None, None, K)
pit = next((x for x in pc['items'] if x['id'] == iid), None) if st == 200 else None
check('the listing is in the partner API catalog, at the partner\'s price', pit is not None and pit['price'] > 1000, (st, pit))
if pit:
    st, pb = call('POST', '/v2/partner/bookings', None, {'inventoryId': iid, 'quantity': 1, 'travelDate': DAY, 'customerName': 'API traveller', 'externalReference': 'OTA-5521', 'rate': R(1)}, K)
    check('partner booking placed on its credit, with its own reference', st == 200 and pb['externalReference'] == 'OTA-5521' and pb['payment'] == 'Credit', (st, pb))

step('8. Resale chain: Coastal (Premium Plus, handshake with Skyline) resells it; a stranger buys from Coastal')
st, rs = call('POST', f'/inventory/{iid}/resell', coastal, {'title': 'Rooftop jazz night (Coastal)', 'currency': 'INR', 'fxRate': 1, 'visibility': 'Marketplace', 'allMarkets': True, 'markets': [],
                                                            'bookingMode': 'Online', 'allowResale': False, 'agentMarkupType': 'Fixed', 'agentMarkup': 50, 'handshakeMarkupType': 'Fixed', 'handshakeMarkup': 100, 'openMarkupType': 'Fixed', 'openMarkup': 150})
check("Coastal's resale listing costs Coastal Skyline's Handshake price 1200", st == 200 and rs['resale']['chainOk'] and rs['resale']['costPrice'] == 1200, (st, rs if st != 200 else rs['resale']))
if st == 200:
    st, gs = call('GET', f"/marketplace/{rs['id']}", stranger)
    check('the stranger sees Coastal (not Skyline) at 1200 + Coastal\'s Open markup 150 = 1350', st == 200 and gs['price'] == 1350 and gs['seller']['agencyName'].startswith('Coastal'), (st, gs.get('price'), gs.get('seller', {}).get('agencyName')))
    st, b4 = call('POST', '/bookings', stranger, {'inventoryId': rs['id'], 'quantity': 1, 'travelDate': DAY, 'customerName': 'Ravi Kumar', 'customerPhone': '9000000104',
                                                  'payDirect': True, 'travellers': [{'name': 'Ravi Kumar'}], 'rate': R(1)})
    check('stranger books from Coastal', st == 200 and b4['seller']['agencyName'].startswith('Coastal'), (st, b4))
    sales = call('GET', '/bookings?scope=sales&pageSize=100', sky)[1]
    rows = sales['items'] if isinstance(sales, dict) else sales
    up = next((r for r in rows if r['inventoryId'] == iid and r['buyer']['agencyName'].startswith('Coastal')), None)
    check('Coastal automatically bought the same from Skyline on its handshake credit (1200)', up is not None and up['paymentMethod'] == 'Credit' and up['totalAmount'] == 1200, up and (up['paymentMethod'], up['totalAmount']))
    check("the stranger never sees Skyline in the chain", 'Skyline' not in json.dumps(call('GET', f"/bookings/{b4['id']}", stranger)[1]))

step('9. Stock is held only at the original listing')
root = call('GET', f'/inventory/{iid}', sky)[1]
held = 2 + 1 + 1 + (1 if item else 0) + (1 if pit else 0) + (1 if st == 200 else 0)
check(f'30 for sale - {held} booked = {30 - held} left at Skyline (the resale copy holds none)', root['availableQuantity'] == 30 - held, root['availableQuantity'])

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
