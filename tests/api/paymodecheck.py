"""Booking modes (Online for any buyer, Request only with counter offers, Offline + payment link) and sellers' own gateways. Run on fresh demo data."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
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

coastal = login('coastal@eventgaruda.com'); buyer = login('buyer@eventgaruda.com'); admin = login('admin@eventgaruda.com', 'Admin@1234')
st, mine = call('GET', '/inventory', coastal)
ek = next(i for i in mine if 'EK 511 (Coastal block)' in i['title'])
st, full = call('GET', f"/inventory/{ek['id']}", coastal)
KEYS = ('category', 'title', 'description', 'origin', 'destination', 'startDate', 'endDate', 'totalQuantity', 'unit', 'currency', 'netPrice', 'visibility', 'bookingMode',
        'apiDistribution', 'status', 'attributes', 'images', 'inclusions', 'exclusions', 'cancellationPolicy', 'terms', 'gstPercent', 'agentMarkupType', 'agentMarkup',
        'handshakeMarkupType', 'handshakeMarkup', 'openMarkupType', 'openMarkup', 'allMarkets', 'markets', 'allowResale', 'advertiseDeal', 'allowPartnerChannels')
base = {k: full[k] for k in KEYS}; base['selectedAgentIds'] = []
def set_mode(mode):
    st, r = call('PUT', f"/inventory/{ek['id']}", coastal, {**base, 'bookingMode': mode})
    return st
def book(qty=1):
    return call('POST', '/bookings', buyer, {'inventoryId': ek['id'], 'quantity': qty, 'travelDate': None, 'travellers': [{'name': 'Ravi Kumar'}],
                                            'customerName': 'Ravi Kumar', 'customerPhone': '9000000001', 'notes': None, 'payDirect': True})

# ---- seller connects their own gateway ----
st, d = call('GET', '/account/payments', coastal)
check('seller payments page: allowed, nothing connected', st == 200 and d['allowed'] and d['gateways'] == [], d)
st, r = call('POST', '/account/payments/gateways', coastal, {'provider': 'Paytm', 'keyId': 'MID123', 'secret': 'short', 'live': False, 'isDefault': True})
check('Paytm merchant key length checked', st == 400, r)
st, bad = call('POST', '/account/payments/gateways', coastal, {'provider': 'Razorpay', 'keyId': 'rzp_test_fake', 'secret': 'not-a-real-secret', 'live': False, 'isDefault': False})
check('wrong Razorpay keys fail the check (not live)', st == 200 and bad['status'] == 'Failed' and bad['lastError'], bad)
st, g = call('POST', '/account/payments/gateways', coastal, {'provider': 'Simulated', 'keyId': 'sim', 'secret': 'sim', 'live': False, 'isDefault': True})
check('working keys: live immediately', st == 200 and g['status'] == 'Active' and g['isDefault'], g)
st, item = call('GET', f"/marketplace/{ek['id']}", buyer)
check('listing tells the buyer they pay the seller now', item['sellerPays'] == 'gateway' and item['bookingMode'] == 'Online', item.get('sellerPays'))

# ---- Online: any buyer pays the seller's gateway, confirmed when paid ----
st, b1 = book()
check('Online booking (no handshake): waits for payment, 30-minute window', st == 200 and b1['payOnline'] and b1['status'] == 'Pending' and b1['payBy'] and b1['sellerGateway'] == 'Simulated', b1)
st, c = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b1['id']})
check('checkout opens the seller\'s gateway', st == 200 and c['provider'] == 'Simulated' and c['payeeName'] == 'Coastal Beach Festivals', c)
st, p = call('POST', '/payments/verify', buyer, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_1', 'signature': 'simulated-success'})
check('paid to the seller: no platform payout', st == 200 and p['status'] == 'Paid' and p['payoutStatus'] == 'NotApplicable', p)
st, b1v = call('GET', f"/bookings/{b1['id']}", buyer)
check('booking confirmed instantly on payment, invoice issued', b1v['status'] == 'Confirmed' and b1v['paymentStatus'] == 'Paid' and b1v['invoiceNumber'], (b1v['status'], b1v['paymentStatus'], b1v['invoiceNumber']))
st, b2 = book()
st, c2 = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b2['id']})
st, r = call('POST', '/payments/verify', buyer, {'paymentId': c2['paymentId'], 'orderId': c2['orderId'], 'gatewayPaymentId': 'x', 'signature': 'forged'})
check('forged payment rejected', st == 400, r)

# ---- admin switches the seller's gateway off -> platform gateway takes over ----
st, lst = call('GET', '/admin/seller-gateways', admin)
row = next(x for x in lst['gateways'] if x['id'] == g['id'])
call('POST', f"/admin/seller-gateways/{row['id']}/disable", admin, {'note': 'KYC pending'})
st, c3 = call('POST', '/payments/booking-checkout', buyer, {'bookingId': b2['id']})
check('switched off: buyer pays through the platform instead', st == 200 and c3['payeeName'] is None, c3)
st, r = call('PUT', f"/account/payments/gateways/{g['id']}", coastal, {'provider': 'Simulated', 'keyId': 'sim', 'secret': None, 'live': False, 'isDefault': True})
check('seller cannot re-enable a switched-off gateway', st == 400, r)
st, _ = call('POST', f"/admin/seller-gateways/{row['id']}/enable", admin)
check('admin switches it back on (keys re-checked)', st == 204)
call('PUT', '/admin/seller-gateways/settings', admin, {'allowed': False})
st, b3 = book()
check('platform switch off: Online booking no longer waits for the seller\'s gateway', st == 200 and not b3['payOnline'], b3)
call('PUT', '/admin/seller-gateways/settings', admin, {'allowed': True})

# ---- Online with only a payment link: live at once ----
call('DELETE', f"/account/payments/gateways/{g['id']}", coastal)
call('DELETE', f"/account/payments/gateways/{bad['id']}", coastal)
st, r = call('PUT', '/account/payments/link', coastal, {'link': 'not a link'})
check('payment link must be a real link', st == 400, r)
call('PUT', '/account/payments/link', coastal, {'link': 'https://razorpay.me/@coastalholidays'})
st, b4 = book()
check('payment link only: booking goes live at once with the link', st == 200 and b4['status'] == 'Confirmed' and b4['paymentLink'] == 'https://razorpay.me/@coastalholidays' and b4['paymentStatus'] == 'Awaiting', b4)

# ---- Request only: accept, counter or decline ----
check('seller switches the listing to Request only', set_mode('RequestOnly') == 200)
st, r1 = book(2)
check('Request only: no money, waits for the seller', st == 200 and r1['status'] == 'Pending' and not r1['payOnline'] and r1['paymentLink'] is None, r1)
st, r = call('POST', f"/bookings/{r1['id']}/counter", coastal, {'unitPrice': 18500, 'note': 'Best price for 2 seats'})
check('seller counters with a new price', st == 200 and r['counterUnitPrice'] == 18500, r)
st, r = call('POST', '/payments/booking-checkout', buyer, {'bookingId': r1['id']})
check('buyer must answer the new price before paying', st == 400, r)
st, r = call('POST', f"/bookings/{r1['id']}/counter", buyer, {'unitPrice': 1, 'note': None})
check('only the seller can counter', st == 404, r)
st, acc = call('POST', f"/bookings/{r1['id']}/counter/accept", buyer)
check('buyer accepts: confirmed at the new price', st == 200 and acc['status'] == 'Confirmed' and acc['totalAmount'] == 37000 and acc['counterUnitPrice'] is None and acc['invoiceNumber'], acc)
st, r = call('PUT', f"/bookings/{r1['id']}/payment-link", coastal, {'link': 'https://rzp.io/l/coastal-r1'})
check('seller attaches a payment link to the booking', st == 200 and r['paymentLink'] == 'https://rzp.io/l/coastal-r1')
st, before = call('GET', f"/inventory/{ek['id']}", coastal)
st, r2 = book(1)
call('POST', f"/bookings/{r2['id']}/counter", coastal, {'unitPrice': 25000, 'note': None})
st, dec = call('POST', f"/bookings/{r2['id']}/counter/decline", buyer, {'note': 'Too high'})
st, after = call('GET', f"/inventory/{ek['id']}", coastal)
check('buyer declines: request closed, seat released', st == 200 and dec['status'] == 'Cancelled' and after['availableQuantity'] == before['availableQuantity'], (dec.get('status'), before['availableQuantity'], after['availableQuantity']))

# ---- Offline: unchanged (seller confirms), counter works too ----
set_mode('Offline')
st, o1 = book()
check('Offline: request waits for the seller', st == 200 and o1['status'] == 'Pending' and not o1['payOnline'], o1)
st, r = call('POST', f"/bookings/{o1['id']}/confirm", coastal, {'note': None, 'supplierReference': 'PNR1', 'ticketDetails': None, 'attachmentUrl': None})
check('seller confirms the offline request', st == 200 and r['status'] == 'Confirmed', r)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
