"""Own portals (B2B + B2C) and partner API v2. Run on fresh demo data."""
import json, urllib.request as u, urllib.error
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, headers=None):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {}), **(headers or {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r) as res:
            body = res.read()
            return res.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'):
    return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

buyer = login('buyer@eventgaruda.com'); sky = login('skyline@eventgaruda.com'); globe = login('globe@eventgaruda.com')

# ---------- public portal ----------
st, site = call('GET', '/sites/wanderlust')
check('portal available (Basic plan + add-on)', st == 200 and site['available'] and site['b2CEnabled'] and site['onlinePayment'], site)
st, cat = call('GET', '/sites/wanderlust/catalog')
titles = [i['title'] for i in cat]
dxb = next((i for i in cat if i['title'].startswith('DEL → DXB Series')), None)
check('catalog has handshake supplier content (Skyline, Himalaya)', dxb is not None and any('Manali' in (i['origin'] or '') for i in cat), titles)
check('no content from non-handshake supplier (Coastal pending)', not any('Taj' in t or 'Goa Beach' in t for t in titles), titles)
check('B2C price = handshake cost + 8%', dxb and abs(dxb['price'] - round(19656 * 1.08, 2)) < 0.02, dxb and dxb['price'])
check('no supplier name / PNR in portal item', dxb and 'seller' not in dxb and 'pnr' not in (dxb['attributes'] or {}), dxb)
st, full = call('GET', f"/sites/wanderlust/catalog/{dxb['id']}")
check('supplier name removed from description', 'Skyline' not in (full['description'] or '') and 'Skyline' not in (full['cancellationPolicy'] or ''), full['description'])

st, order = call('POST', '/sites/wanderlust/orders', None, {'inventoryId': dxb['id'], 'quantity': 1, 'travellers': [{'name': 'Meera Iyer', 'age': 30, 'gender': 'Female'}],
    'customerName': 'Meera Iyer', 'customerEmail': 'meera@example.com', 'customerPhone': '9876500000'})
check('B2C guest order placed, confirmed via handshake (Skyline Online)', st == 200 and order['status'] == 'Confirmed' and order['payment'] == 'Online' and not order['paid'], (st, order))
ref = order['reference']
st, _ = call('GET', f'/sites/wanderlust/orders/{ref}?email=wrong@example.com')
check('order lookup needs matching email', st == 404)
st, c = call('POST', f'/sites/wanderlust/orders/{ref}/pay', None, {'email': 'meera@example.com'})
st2, paid = call('POST', f'/sites/wanderlust/orders/{ref}/verify?email=meera@example.com', None, {'paymentId': c['paymentId'], 'orderId': c['orderId'], 'gatewayPaymentId': 'pay_sim_web', 'signature': 'simulated-success'})
check('traveller pays online -> paid', st == 200 and st2 == 200 and paid['paid'], (st, st2, paid))

st, trips = call('GET', '/bookings?scope=trips', buyer)
check('owner (Wanderlust) has the purchase from Skyline in My Trips', any(b['inventoryId'] == dxb['id'] and b['customerName'] == 'Meera Iyer' for b in trips), [b['customerName'] for b in trips])

# ---------- B2B sub-agent ----------
st, lg = call('POST', '/sites/wanderlust/auth/login', None, {'email': 'subagent@eventgaruda.com', 'password': 'Demo@1234'})
check('sub-agent login', st == 200 and lg['token'], lg)
pt = lg['token']
st, cat2 = call('GET', '/sites/wanderlust/catalog', pt)
d2 = next(i for i in cat2 if i['id'] == dxb['id'])
check('B2B price = cost + 2%', abs(d2['price'] - round(19656 * 1.02, 2)) < 0.02, d2['price'])
st, o2 = call('POST', '/sites/wanderlust/orders', pt, {'inventoryId': dxb['id'], 'quantity': 1, 'customerName': 'Arjun K', 'customerPhone': '9000000000'})
check('B2B order on credit', st == 200 and o2['payment'] == 'Credit', (st, o2))
st, me = call('GET', '/sites/wanderlust/auth/me', pt)
check('sub-agent credit used', st == 200 and abs(me['creditUsed'] - o2['totalAmount']) < 0.01, me)
st, _ = call('GET', '/auth/me', pt)
check('portal token rejected by agent API', st == 401, st)
st, _ = call('GET', '/sites/wanderlust/my/orders', buyer)
check('agent token rejected by portal-customer API', st == 401, st)
st, mine = call('GET', '/sites/wanderlust/my/orders', pt)
check('sub-agent sees own orders', st == 200 and len(mine) == 1, mine)

st, reg = call('POST', '/sites/wanderlust/auth/register', None, {'name': 'New Agent', 'company': 'NA Travels', 'email': 'new@agent.test', 'phone': '9111111111', 'password': 'Secret@123'})
check('new sub-agent registration pending approval', st == 200 and reg.get('pending'), reg)

# ---------- owner management ----------
st, mp = call('GET', '/my-portal', buyer)
check('owner sees portal + entitlement (add-on)', st == 200 and mp['portal']['slug'] == 'wanderlust' and mp['entitlement']['portal'] and not mp['entitlement']['portalByPlan'], mp and mp.get('entitlement'))
st, orders = call('GET', '/my-portal/orders', buyer)
check('owner sees both orders with cost and margin', st == 200 and len(orders) == 2 and all(o['costAmount'] and o['totalAmount'] > o['costAmount'] for o in orders), orders)
st, custs = call('GET', '/my-portal/customers', buyer)
pend = next(x for x in custs if x['email'] == 'new@agent.test')
st, _ = call('PUT', f"/my-portal/customers/{pend['id']}", buyer, {'status': 'Active', 'creditLimit': 25000, 'markupType': None, 'markupValue': None})
st, lg2 = call('POST', '/sites/wanderlust/auth/login', None, {'email': 'new@agent.test', 'password': 'Secret@123'})
check('owner approves sub-agent -> can log in', st == 200, lg2)
b2b = next(o for o in orders if o['channel'] == 'PortalB2B')
st, r = call('POST', f"/my-portal/orders/{b2b['id']}/mark-paid", buyer, {'reference': 'NEFT 123'})
st, me = call('GET', '/sites/wanderlust/auth/me', pt)
check('mark paid frees sub-agent credit', me['creditUsed'] == 0, me)

# ---------- partner API v2 ----------
K = {'X-Api-Key': 'm4tp_demo_skyline_partner_key_0001'}
st, pc = call('GET', '/v2/partner/catalog', None, None, K)
check('partner catalog (Skyline own allowed content)', st == 200 and pc['count'] > 0 and pc['supplier'] == 'Skyline Live Events', pc if st != 200 else pc['count'])
it = next(i for i in pc['items'] if i['title'].startswith('DEL → GOI'))
check('partner price = Skyline net + 4%', abs(it['price'] - round(4100 * 1.04, 2)) < 0.02, it['price'])
st, pb = call('POST', '/v2/partner/bookings', None, {'inventoryId': it['id'], 'quantity': 2, 'customerName': 'Group lead', 'externalReference': 'TBX-991'}, K)
check('partner books (in-house stock for Skyline)', st == 200 and pb['externalReference'] == 'TBX-991' and pb['payment'] == 'Credit', (st, pb))
st, pcan = call('POST', f"/v2/partner/bookings/{pb['reference']}/cancel", None, {'reason': 'Changed plan'}, K)
check('partner cancel -> request (confirmed) or cancelled (pending)', st == 200 and pcan['status'] in ('Cancelled', 'CancellationRequested'), pcan)
st, _ = call('GET', '/v2/partner/catalog', None, None, {'X-Api-Key': 'm4tp_wrong'})
check('bad partner key rejected', st == 401)
st, np = call('POST', '/my-api-partners', sky, {'name': 'Second partner', 'contactEmail': None, 'markupType': 'Fixed', 'markupValue': 200, 'canBook': False, 'creditLimit': 0, 'isActive': True})
check('seller creates partner key', st == 200 and np['apiKey'].startswith('m4tp_'), np)
st, pc2 = call('GET', '/v2/partner/catalog', None, None, {'X-Api-Key': np['apiKey']})
st3, r = call('POST', '/v2/partner/bookings', None, {'inventoryId': it['id'], 'quantity': 1, 'customerName': 'x'}, {'X-Api-Key': np['apiKey']})
check('read-only key: catalog ok, booking refused', st == 200 and st3 == 403, (st, st3))

# ---------- supplier control & entitlement ----------
inv = call('GET', f"/inventory/{dxb['id']}", sky)[1]
call('PUT', f"/inventory/{dxb['id']}", sky, {**inv, 'allowPartnerChannels': False, 'selectedAgentIds': []})
st, cat3 = call('GET', '/sites/wanderlust/catalog')
check('supplier switches off partner channels -> gone from portal', not any(i['id'] == dxb['id'] for i in cat3))
call('PUT', f"/inventory/{dxb['id']}", sky, {**inv, 'allowPartnerChannels': True, 'selectedAgentIds': []})

st, r = call('PUT', '/my-portal', globe, {'id': None, 'slug': 'globe-trips', 'subdomain': None, 'customDomain': None, 'customDomainApproved': False, 'brandName': 'Globe Trips',
    'tagline': None, 'about': None, 'logoUrl': None, 'primaryColor': '#5c2d91', 'accentColor': '#e85d04', 'contactEmail': None, 'contactPhone': None,
    'b2BEnabled': True, 'b2BAutoApprove': False, 'b2BMarkupType': 'Percent', 'b2BMarkup': 2, 'b2CEnabled': True, 'b2CMarkupType': 'Percent', 'b2CMarkup': 10,
    'b2COnlinePayment': True, 'includeOwnInventory': True, 'includeSupplierContent': True, 'isActive': True, 'suspendedByAdmin': False})
st2, gs = call('GET', '/sites/globe-trips')
check('portal without plan/add-on is saved but not live', st == 200 and st2 == 200 and gs['available'] is False, (st, r, gs))
st, r = call('PUT', '/my-portal', globe, {**{'slug': 'admin'}, **{k: v for k, v in [('brandName', 'X'), ('primaryColor', '#000000'), ('accentColor', '#000000'), ('b2BEnabled', True), ('b2CEnabled', True)]}})
check('reserved slug refused', st == 400, r)
print('\nFAILURES:', ', '.join(fails) if fails else 'none')
