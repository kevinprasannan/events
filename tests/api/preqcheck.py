"""Product requests (owner, 22 Nov 2026): a buyer asks opted-in suppliers (category + place) for a product; fee held from the wallet,
charged only when the booking is confirmed, released otherwise; suppliers quote with validity or decline with a reason; the buyer talks
to a limited number and closes the deal with one: a booking at the agreed price. Limits: open per plan, in talks, blocked agencies."""
import json, sys, time, datetime, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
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

admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('buyer@eventgaruda.com'); coastal = login('coastal@eventgaruda.com'); himalaya = login('himalaya@eventgaruda.com')
citytours = login('cityshows@eventgaruda.com'); liberty = login('liberty@eventgaruda.com'); skyline = login('skyline@eventgaruda.com')
buyer_id = call('GET', '/auth/me', buyer)[1]['id']
wallet = lambda: call('GET', '/price-service', buyer)[1]['walletBalance']
day = (datetime.date.today() + datetime.timedelta(days=40)).isoformat()

# ---- Rules ----
st, s = call('PUT', '/admin/product-requests/settings', admin, {'enabled': True, 'fee': 49, 'feeByCategory': {}, 'expiryHours': 48, 'maxExpiryHours': 168, 'maxInTalks': 2,
    'dailyCap': 10, 'maxOpenByPlan': {'Basic': 2, 'BasicPlus': 5, 'Premium': 10, 'PremiumPlus': 15, 'PremiumPlusApi': 20}, 'minSupplierPlan': 'BasicPlus', 'maxQuoteHours': 168, 'blockedAgencyIds': []})
check('admin saves the rules', st == 200 and s['fee'] == 49 and s['maxInTalks'] == 2, (st, s))

# ---- Suppliers opt in by category + place ----
prefs = lambda t, cats, places: call('PUT', '/product-requests/prefs', t, {'enabled': True, 'categories': cats, 'places': places, 'canReceive': True, 'why': None})
check('Coastal opts in: events in Goa', prefs(coastal, ['Event'], ['Goa'])[0] == 200)
check('Himalaya opts in: events anywhere in India', prefs(himalaya, ['Event'], ['India'])[0] == 200)
check('Liberty (USA) opts in: events everywhere', prefs(liberty, ['Event'], [])[0] == 200)
check('City Tours opts in: events in Kerala only', prefs(citytours, ['Event'], ['Kerala'])[0] == 200)
st, e = prefs(buyer, ['Event'], [])
check('a Basic agency can\'t receive requests (plan minimum)', st == 400, (st, e))

# ---- The fee is held from the wallet ----
req = {'category': 'Event', 'title': 'NYE beach party Goa, 2 VIP passes', 'details': 'Couple, VIP deck, table near the stage', 'origin': None, 'destination': 'Goa',
       'travelDate': day, 'endDate': None, 'quantity': 1, 'adults': 2, 'children': 0, 'budget': 60000, 'budgetCurrency': 'INR', 'fromInventoryId': None,
       'fields': [{'label': 'Section', 'value': 'VIP deck'}, {'label': 'Seats', 'value': 'Together'}], 'expiryHours': 24}
adjust = lambda amt: call('POST', f'/admin/deals/accounts/{buyer_id}/adjust', admin, {'amount': amt, 'note': 'test', 'payLaterLimit': None})
adjust(round(30 - wallet(), 2))
st, e = call('POST', '/product-requests', buyer, req)
check('not enough in the wallet: refused with "top up"', st == 400 and 'top up' in e['message'].lower(), (st, e))
adjust(470)
check('wallet ready (500)', abs(wallet() - 500) < 0.01, wallet())
st, info = call('GET', '/product-requests/new-info?category=Event', buyer)
check('new request info: fee 49, limits by plan', st == 200 and info['fee'] == 49 and info['maxOpen'] == 2 and info['maxInTalks'] == 2, info)
st, e = call('POST', '/product-requests', buyer, {**req, 'category': 'Visa', 'title': 'Schengen visa for 3'})
check('a removed product (visa): refused, no fee taken', st == 400 and 'events only' in e['message'].lower() and abs(wallet() - 500) < 0.01, (st, e, wallet()))
st, r = call('POST', '/product-requests', buyer, req)
check('request raised: sent to the 3 matching suppliers (Goa, India, everywhere)', st == 200 and r['sentTo'] == 3 and r['status'] == 'Open', (st, r if st != 200 else r['sentTo']))
check('fee held: wallet 500 → 451', r.get('feeStatus') == 'Held' and abs(wallet() - 451) < 0.01, (r.get('feeStatus'), wallet()))
rid = r['id']

# ---- Who sees it ----
inc = lambda t: [x['id'] for x in call('GET', '/product-requests/incoming', t)[1]]
check('matching suppliers see it', rid in inc(coastal) and rid in inc(himalaya) and rid in inc(liberty))
check("a supplier for another place and not-opted-in suppliers don't", rid not in inc(citytours) and rid not in inc(skyline))
st, e = call('POST', f'/product-requests/{rid}/offer', citytours, {'price': 1000, 'currency': 'INR', 'validHours': 24, 'note': None, 'inventoryId': None})
check("a supplier it wasn't sent to can't quote", st == 403, (st, e))
item = next(x for x in call('GET', '/product-requests/incoming', coastal)[1] if x['id'] == rid)
check('the supplier sees the request details and the buyer, not the fee', item['title'] == req['title'] and item['buyer'] == 'Wanderlust Tickets' and item['feeAmount'] == 0 and len(item['fields']) == 2, item)

# ---- Offers and declines ----
st, e = call('POST', f'/product-requests/{rid}/offer', coastal, {'price': 50000, 'currency': 'USD', 'validHours': 24, 'note': None, 'inventoryId': None})
check('quote must be in a trade currency', st == 400, (st, e))
st, o1 = call('POST', f'/product-requests/{rid}/offer', coastal, {'price': 50000, 'currency': 'INR', 'validHours': 24, 'note': 'VIP deck, table for 2, welcome drinks', 'inventoryId': None})
check('Coastal sends a price with a validity', st == 200 and o1['myOffer']['price'] == 50000 and o1['myOffer']['valid'], (st, o1))
st, o2 = call('POST', f'/product-requests/{rid}/offer', himalaya, {'price': 52000, 'currency': 'INR', 'validHours': 24, 'note': None, 'inventoryId': None})
st, o3 = call('POST', f'/product-requests/{rid}/offer', liberty, {'price': 650, 'currency': 'USD', 'validHours': 24, 'note': None, 'inventoryId': None})
check('three offers in', all(x['myOffer'] for x in (o2, o3)))
notes = lambda t: [n['type'] for n in call('GET', '/notifications?take=50', t)[1]['items']]
check('suppliers get the new-request alert (stored)', 'preq.new' in notes(coastal) and 'preq.new' in notes(liberty), notes(coastal)[:5])
check('the buyer gets an alert for each offer (stored)', notes(buyer).count('preq.offer') >= 3, notes(buyer)[:8])
st, e = call('POST', f'/product-requests/{rid}/decline', himalaya, {'reason': ''})
check('declining needs a reason', st == 400)

mine = next(x for x in call('GET', '/product-requests', buyer)[1] if x['id'] == rid)
offers = {o['supplier']: o for o in mine['offers']}
check('the buyer sees every offer, cheapest first in their own currency (USD 650 ≈ INR 5x,xxx)', [o['supplier'] for o in mine['offers']] == ['Coastal Beach Festivals', 'Himalaya Concerts', 'Liberty Ticket Desk'] and len(mine['offers']) == 3, [(o['supplier'], o['price'], o.get('approx')) for o in mine['offers']])
check('a foreign-currency offer shows its value in the buyer currency', next(o for o in mine['offers'] if o['currency'] == 'USD')['approxCurrency'] == 'INR')
cid, hid, lid = offers['Coastal Beach Festivals']['id'], offers['Himalaya Concerts']['id'], offers['Liberty Ticket Desk']['id']

# ---- Talks (max 2 at once) and messages ----
check('talk to Coastal', call('POST', f'/product-requests/{rid}/offers/{cid}/talk', buyer)[0] == 200)
check('talk to Himalaya', call('POST', f'/product-requests/{rid}/offers/{hid}/talk', buyer)[0] == 200)
st, e = call('POST', f'/product-requests/{rid}/offers/{lid}/talk', buyer)
check('a third supplier in talks is refused (limit 2)', st == 400 and '2 suppliers' in e['message'], (st, e))
st, e = call('POST', f'/product-requests/{rid}/offers/{lid}/messages', buyer, {'body': 'hi'})
check("no messages before talks", st == 400)
call('POST', f'/product-requests/{rid}/offers/{cid}/messages', buyer, {'body': 'Can you add a sunset cruise?'})
st, x = call('POST', f'/product-requests/{rid}/offers/{cid}/messages', coastal, {'body': 'Yes, included at the same price.'})
check('buyer and supplier talk', st == 200 and len(x['myOffer']['messages']) == 2, (st, x if st != 200 else x['myOffer']['messages']))
st, x = call('POST', f'/product-requests/{rid}/decline', himalaya, {'reason': 'VIP deck sold out'})
mine = next(x for x in call('GET', '/product-requests', buyer)[1] if x['id'] == rid)
h = next(o for o in mine['offers'] if o['id'] == hid)
check('a supplier withdraws with a reason; it frees a talk slot', h['status'] == 'Withdrawn' and h['reason'] == 'VIP deck sold out' and mine['inTalks'] == 1, (h['status'], h['reason'], mine['inTalks']))

# ---- Open requests per plan; cancel releases the fee ----
st, r2 = call('POST', '/product-requests', buyer, {**req, 'title': 'Sunburn day pass x4'})
check('second open request (fee held again: 402)', st == 200 and abs(wallet() - 402) < 0.01, (st, wallet()))
st, e = call('POST', '/product-requests', buyer, {**req, 'title': 'Third'})
check("third open request refused (Basic: 2 open)", st == 400 and 'open requests' in e['message'], (st, e))
st, c = call('POST', f"/product-requests/{r2['id']}/cancel", buyer, {'reason': 'Changed plans'})
check('cancelled: fee released (back to 451)', st == 200 and c['status'] == 'Cancelled' and c['feeStatus'] == 'Released' and abs(wallet() - 451) < 0.01, (st, c.get('feeStatus'), wallet()))

# ---- Close the deal: a booking at the agreed price ----
st, d = call('POST', f'/product-requests/{rid}/offers/{cid}/deal', buyer)
check('deal closed with Coastal: request is a booking', st == 200 and d['status'] == 'Deal' and d['bookingReference'], (st, d))
won = next(o for o in d['offers'] if o['id'] == cid); lost = next(o for o in d['offers'] if o['id'] == lid)
check('the winner is Won, the others Lost', won['status'] == 'Won' and lost['status'] == 'Lost')
trips = call('GET', '/bookings?scope=trips', buyer)[1]
bk = next((b for b in (trips if isinstance(trips, list) else trips.get('items', [])) if b['reference'] == d['bookingReference']), None)
check('the booking is at the agreed price (INR 50,000)', bk and abs(bk['totalAmount'] - 50000) < 1, bk and bk['totalAmount'])
check('fee still held until the supplier confirms', d['feeStatus'] == 'Held' and abs(wallet() - 451) < 0.01)
st, cf = call('POST', f"/bookings/{d['bookingId']}/confirm", coastal, {'note': None, 'supplierReference': 'GOA-VIP', 'ticketDetails': None, 'attachmentUrl': None})
check('Coastal confirms the booking', st == 200 and cf['status'] == 'Confirmed', (st, cf))
time.sleep(11)
mine = next(x for x in call('GET', '/product-requests', buyer)[1] if x['id'] == rid)
check('booking confirmed → the fee is charged (wallet stays 451)', mine['feeStatus'] == 'Charged' and abs(wallet() - 451) < 0.01, (mine['feeStatus'], wallet()))
st, e = call('POST', f'/product-requests/{rid}/offer', liberty, {'price': 600, 'currency': 'USD', 'validHours': 24, 'note': None, 'inventoryId': None})
check('closed request: no more offers', st == 400)

# ---- To-do, admin list, blocked agency ----
st, r3 = call('POST', '/product-requests', buyer, {**req, 'title': 'Comedy night, 6 seats'})
todo = call('GET', '/todo', coastal)[1]
check("supplier's to-do: answer the new request", any(i['key'] == f"preq:{r3['id']}" for i in todo['items']), [i['key'] for i in todo['items']][:8])
st, al = call('GET', '/admin/product-requests', admin)
check('admin sees every request with fee and offers', st == 200 and any(x['id'] == rid and x['feeStatus'] == 'Charged' and len(x['offers']) == 3 for x in al))
call('POST', f"/product-requests/{r3['id']}/cancel", buyer, {'reason': None})
call('PUT', '/admin/product-requests/settings', admin, {**s, 'blockedAgencyIds': [buyer_id]})
st, e = call('POST', '/product-requests', buyer, {**req, 'title': 'Blocked'})
check('a blocked agency cannot raise requests', st == 403, (st, e))
call('PUT', '/admin/product-requests/settings', admin, {**s, 'blockedAgencyIds': []})

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
