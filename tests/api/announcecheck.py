"""Deal announcements (29 Nov 2026): a seller announces a better deal to My agents / handshake agents / every agency, paid from the wallet.
Normal API with sample data (Development). Usage: python tests/api/announcecheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, sys, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@marketplace4travel.com', 'Admin@1234')
seller = login('test.premiumplusapi@test.m4t')
buyer = login('test.basic@test.m4t')
me = lambda t: call('GET', '/auth/me', t)[1]
seller_id, buyer_id = me(seller)['id'], me(buyer)['id']

# known prices, fresh limits
s = call('GET', '/admin/announcements', admin)[1]['settings']
s.update(enabled=True, openEnabled=True, perDay=10, perListingPerDay=1, pricePerLevel={'myagents': 10, 'handshake': 25, 'open': 100}, pricePerEmail=0.5, pricePerWhatsApp=1)
s['freePerMonth']['PremiumPlusApi'] = 1
s['blockedSellers'] = []
check('admin saves settings', call('PUT', '/admin/announcements', admin, s)[0] == 200)
call('PUT', '/deal-feed/mute', buyer, {'all': False, 'sellers': []})

mine = call('GET', '/announcements', seller)[1]
check('Premium Plus API seller: all three levels allowed', all(l['allowed'] for l in mine['levels']), mine['levels'])
lst = [i for i in call('GET', '/inventory?status=Active', seller)[1] if not i.get('resale')]
market = [i for i in lst if i['visibility'] == 'Marketplace']
sel = [i for i in lst if i['visibility'] != 'Marketplace']
check('seller has active listings', len(market) >= 2, len(lst))
a, b = market[0], market[1]

# already used? sends from earlier runs count against free + per listing; pick listings not announced today
today_ids = {x['inventoryId'] for x in mine['items'] if x['createdAt'][:10] == mine['items'][0]['createdAt'][:10]} if mine['items'] else set()
fresh = [i for i in market if i['id'] not in today_ids]
if len(fresh) >= 2: a, b = fresh[0], fresh[1]

body = {'inventoryId': a['id'], 'level': 'handshake', 'places': None, 'pastBuyersOnly': False, 'email': False, 'whatsApp': False, 'message': 'Better deal: 10 seats released, instant confirmation.', 'days': 5}
st, pv = call('POST', '/announcements/preview', seller, body)
check('preview: handshake agents counted (Test Agency - Basic among them)', st == 200 and pv['recipients'] >= 1, pv)
free_before = pv['freeLeft']
if free_before == 0:
    # make sure the seller can pay
    call('POST', f'/admin/deals/accounts/{seller_id}/adjust', admin, {'amount': 500, 'note': 'test'})
st, sent = call('POST', '/announcements', seller, body)
check('send: announced', st == 200 and sent['item']['recipients'] == pv['recipients'], sent)
aid = sent['item']['id'] if st == 200 else 0
check('free announcement covers the base price (or 25 charged)', st == 200 and (sent['item']['cost'] == 0) == (free_before > 0), sent)

feed = call('GET', '/deal-feed', buyer)[1]
item = next((f for f in feed if f['id'] == aid), None)
check('buyer feed shows the deal with its own price', item is not None and item['price'] is not None and item['seller'], feed[:1])
nots = call('GET', '/notifications', buyer)[1]
nl = nots if isinstance(nots, list) else nots.get('items', [])
check('buyer got a bell notice (deal.announce)', any(n.get('type') == 'deal.announce' for n in nl), nl[:2])
call('POST', f'/deal-feed/{aid}/click', buyer)
row = next(x for x in call('GET', '/announcements', seller)[1]['items'] if x['id'] == aid)
check('seller sees seen 1+ and opened 1+', row['seen'] >= 1 and row['clicked'] >= 1, row)

st, r = call('POST', '/announcements', seller, body)
check('same listing twice a day refused', st == 400 and 'already announced' in r['message'], r)

# paid: no free left now, email on → cost, wallet short → refused
s['freePerMonth']['PremiumPlusApi'] = 0; call('PUT', '/admin/announcements', admin, s)
acc = call('GET', '/price-service', seller)[1]
bal = (acc.get('account') or acc).get('walletBalance', 0) if isinstance(acc, dict) else 0
if bal > 0: call('POST', f'/admin/deals/accounts/{seller_id}/adjust', admin, {'amount': -bal, 'note': 'test empty'})
b2 = dict(body, inventoryId=b['id'], email=True)
st, pv2 = call('POST', '/announcements/preview', seller, b2)
check('preview: cost = 25 + emails × 0.5', st == 200 and abs(pv2['total'] - (25 + pv2['emails'] * 0.5)) < 0.01, pv2)
check('wallet empty → can\'t send, says why', st == 200 and not pv2['canSend'] and 'wallet' in (pv2['why'] or '').lower(), pv2)
check('send refused too', call('POST', '/announcements', seller, b2)[0] == 400)
call('POST', f'/admin/deals/accounts/{seller_id}/adjust', admin, {'amount': 100, 'note': 'test'})
st, sent2 = call('POST', '/announcements', seller, b2)
check('after top-up: sent and charged', st == 200 and sent2['item']['cost'] == pv2['total'], sent2)
usage = call('GET', f'/admin/deals/accounts/{seller_id}/usage', admin)[1]
check('wallet statement line "Deal announcement"', any(u.get('kind') == 'Announcement' for u in usage), usage[:2])

# mute
call('POST', f'/deal-feed/mute/{seller_id}', buyer)
check('muted supplier: feed empty for it', not [f for f in call('GET', '/deal-feed', buyer)[1] if f['sellerId'] == seller_id])
st, pv3 = call('POST', '/announcements/preview', seller, dict(body, inventoryId=b['id']))
check('preview counts the muted agency', st == 200 and pv3['muted'] >= 1, pv3)
call('PUT', '/deal-feed/mute', buyer, {'all': False, 'sellers': []})

# rules
if sel:
    priv = [i for i in sel if i['visibility'] == 'Private']
    if priv: check('private listing refused', call('POST', '/announcements/preview', seller, dict(body, inventoryId=priv[0]['id']))[0] == 400)
    nonm = [i for i in sel if i['visibility'] == 'SelectedAgents']
    if nonm:
        st, r = call('POST', '/announcements/preview', seller, dict(body, inventoryId=nonm[0]['id'], level='open'))
        check('Open needs a Marketplace listing', st == 400 and 'open Marketplace' in r['message'], r)
st, r = call('POST', '/announcements/preview', seller, dict(body, places='Atlantis'))
check('place filter with no match → nobody', st == 200 and pv['recipients'] > 0 and r['recipients'] == 0 and not r['canSend'], r)
bm = call('GET', '/announcements', buyer)[1]
check('Basic plan: no level allowed', not any(l['allowed'] for l in bm['levels']), bm['levels'])
st, r = call('POST', '/announcements', seller, dict(body, message='<b>hi</b> there'))
check('HTML refused', st == 400)

# admin take down
st, r = call('POST', f'/admin/announcements/{aid}/takedown', admin, {'reason': 'Misleading price'})
check('admin take down', st == 200, r)
check('taken-down deal gone from the feed', not [f for f in call('GET', '/deal-feed', buyer)[1] if f['id'] == aid])
sn = call('GET', '/notifications', seller)[1]; sn = sn if isinstance(sn, list) else sn.get('items', [])
check('seller told (account.announcement)', any(n.get('type') == 'account.announcement' for n in sn))
check('seller list shows the reason', any(x['id'] == aid and 'Misleading' in (x['cancelReason'] or '') for x in call('GET', '/announcements', seller)[1]['items']))

s['freePerMonth']['PremiumPlusApi'] = 20; call('PUT', '/admin/announcements', admin, s)
print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
