"""Hotel listing fields: contact, location, coordinates, amenities checklist, seller-only hotel PNR. Run on fresh demo data."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=30) as res:
            body = res.read(); return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

coastal = login('coastal@demo.m4t'); buyer = login('buyer@demo.m4t'); globe = login('globe@demo.m4t')
st, page = call('GET', '/marketplace?category=Hotel', globe)
taj = next(i for i in page['items'] if i['title'].startswith('Taj Fort Aguada'))
st, d = call('GET', f"/marketplace/{taj['id']}", globe)
a = d['attributes']
check('buyer sees location, pincode, coordinates, phone', a.get('location') == 'Sinquerim Beach' and a.get('pincode') and a.get('latitude') and a.get('hotelPhone'), a)
check('amenities stored as a list', 'Private beach' in a.get('amenities', '') and a['amenities'].count(',') >= 5, a.get('amenities'))
check('hotel PNR hidden from buyers', 'hotelPnr' not in a, a)
st, mine = call('GET', f"/marketplace/{taj['id']}", coastal)
check('seller sees own hotel PNR', mine['attributes'].get('hotelPnr') == 'TAJ-GOA-4471', mine['attributes'])

# Create a listing like the Four Seasons sample
req = {
    'category': 'Hotel', 'title': 'Four Seasons Resort Dubai at Jumeirah Beach | Deluxe Room', 'description': 'Beachfront resort on Jumeirah Beach Road.',
    'origin': 'Dubai', 'destination': None, 'startDate': None, 'endDate': None, 'totalQuantity': 5, 'unit': 'room', 'currency': 'INR', 'netPrice': 42000,
    'visibility': 'Marketplace', 'bookingMode': 'Offline', 'apiDistribution': False, 'status': 'Active',
    'attributes': {'hotelName': 'Four Seasons Resort Dubai at Jumeirah Beach', 'starRating': '5', 'checkInTime': '15:00', 'checkOutTime': '12:00',
                   'hotelPnr': 'FSJBR-237', 'location': 'Jumeirah Beach', 'pincode': '128777', 'latitude': '25.2048', 'longitude': '55.2362',
                   'hotelPhone': '+971 4 270 7777', 'hotelEmail': 'stay.sample@marketplace.example',
                   'address': 'Jumeirah Beach Road, Jumeirah 2, PO Box 128777, Dubai, United Arab Emirates',
                   'amenities': 'Private beach, Swimming pool, Spa and wellness centre, Tennis court, Kids club'},
    'images': [], 'inclusions': None, 'exclusions': None, 'cancellationPolicy': None, 'terms': None, 'gstPercent': 0,
    'selectedAgentIds': [], 'allMarkets': True, 'markets': [],
}
st, inv = call('POST', '/inventory', coastal, req)
check('seller creates hotel with all the new fields', st in (200, 201) and inv and inv['attributes'].get('hotelPnr') == 'FSJBR-237', (st, inv))
if st in (200, 201):
    st, v = call('GET', f"/marketplace/{inv['id']}", globe)
    check('new hotel: buyer gets coordinates and contact but no PNR', st == 200 and v['attributes'].get('longitude') == '55.2362' and v['attributes'].get('hotelEmail') and 'hotelPnr' not in v['attributes'], v if st != 200 else v['attributes'])
# Room prices by occupancy (Taj Fort Aguada: single 12,500, extra adult 4,500, child with bed 3,000, child no bed 1,500, double = listing price)
items_h = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
taj = next(i for i in items_h if i['title'].startswith('Taj Fort Aguada'))
st, tv = call('GET', f"/marketplace/{taj['id']}", buyer)
h = tv.get('hotel') or {}
check('hotel shows room prices by occupancy at the buyer level', st == 200 and h.get('hasSingle') and h.get('hasExtraAdult') and h.get('maxAdults') == 3 and h.get('single') and h.get('extraAdult'), h)
rooms = [{'adults': 2, 'childBed': 1, 'childNoBed': 0}, {'adults': 1, 'childBed': 0, 'childNoBed': 0}, {'adults': 3, 'childBed': 0, 'childNoBed': 1}]
day_h = tv['startDate'][:10]
st, qh = call('POST', '/marketplace/quote', buyer, {'inventoryId': taj['id'], 'quantity': 3, 'travelDate': day_h, 'nights': 2, 'rate': {'optionId': 'hotel', 'guided': False, 'extras': [], 'hotel': {'rooms': rooms}}})
per_night = (tv['price'] + h['childWithBed']) + h['single'] + (tv['price'] + h['extraAdult'] + h['childNoBed'])
check('3 rooms x 2 nights: double + child bed, single, 3 adults + child no bed', st == 200 and abs(qh['total'] - per_night * 2) <= 6, (st, qh, per_night * 2))
st, x = call('POST', '/marketplace/quote', buyer, {'inventoryId': taj['id'], 'quantity': 1, 'travelDate': day_h, 'nights': 1, 'rate': {'optionId': 'hotel', 'guided': False, 'extras': [], 'hotel': {'rooms': [{'adults': 4, 'childBed': 0, 'childNoBed': 0}]}}})
check('more adults than a room takes is refused', st == 400, (st, x))
st, x = call('POST', '/marketplace/quote', buyer, {'inventoryId': taj['id'], 'quantity': 2, 'travelDate': day_h, 'nights': 1, 'rate': {'optionId': 'hotel', 'guided': False, 'extras': [], 'hotel': {'rooms': rooms[:1]}}})
check('rooms must match the number booked', st == 400, (st, x))
st, bh = call('POST', '/bookings', buyer, {'inventoryId': taj['id'], 'quantity': 3, 'travelDate': day_h, 'nights': 2, 'travellers': [{'name': 'Guest'}], 'customerName': 'Guest', 'customerPhone': '9000000001', 'payDirect': True,
                                        'rate': {'optionId': 'hotel', 'guided': False, 'extras': [], 'hotel': {'rooms': rooms}}})
check('booked room by room, rooms on the booking', st in (200, 201) and 'Room 2: 1 adult (single)' in (bh.get('serviceDetails') or '') and abs(bh['totalAmount'] - qh['total']) <= 1, (st, bh if st >= 400 else bh.get('serviceDetails')))
st, qd = call('POST', '/marketplace/quote', buyer, {'inventoryId': taj['id'], 'quantity': 2, 'travelDate': day_h, 'nights': 1})
check('without room details: double rate as before', st == 200 and abs(qd['total'] - tv['price'] * 2) <= 2, (st, qd))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
