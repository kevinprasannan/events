"""Advertising: admin rates, advertiser sign-up (locked to the ad pages), campaign rules, price quote, Razorpay (simulated) payment ->
admin approval, serving by placement and city, one view per person a day, clicks redirect, CPM / CPC charging, budget used up -> ended,
agency opt-out, sponsored line in the traveller confirmation, reports, and agency reward points: earned per ticket copy issued with an ad
(once per booking), never per view / click, spent only on Wallet & Services or toward a plan.
Run on fresh demo data: python tests/api/adscheck.py
"""
import json, sys, urllib.request as u, urllib.error
from datetime import date, timedelta
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://127.0.0.1:5082/api'
fails = []


class NoRedirect(u.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
opener = u.build_opener(NoRedirect)


def call(m, p, t=None, b=None, raw=False):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with opener.open(r, timeout=60) as res:
            body = res.read(); return res.status, (body if raw else json.loads(body) if body else None)
    except urllib.error.HTTPError as e:
        body = e.read()
        if raw: return e.code, e.headers
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]


def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)


def login(e, p='Demo@1234'): return call('POST', '/auth/login', b={'identifier': e, 'password': p})[1]['token']


admin, buyer, sky, globe = login('admin@marketplace4travel.com', 'Admin@1234'), login('buyer@demo.m4t'), login('skyline@demo.m4t'), login('globe@demo.m4t')
st, s = call('GET', '/admin/ads/settings', admin)
check('admin ad settings with placeholder rates', st == 200 and s['enabled'] and s['pointsPerTicket'] == 5 and s['pointValue'] == 0.5 and s['minRedeemPoints'] == 100, s)
st, s = call('PUT', '/admin/ads/settings', admin, {**s, 'cpm': 300, 'cpc': 10, 'minBudget': 500})
check('admin changes the rates', st == 200 and s['cpm'] == 300 and s['cpc'] == 10, s)

st, r = call('POST', '/ads/register', None, {'company': 'Baga Beach Shack', 'name': 'Rosa Dsouza', 'email': 'rosa@bagashack.example', 'phone': '9822000999', 'password': 'Shack@1234', 'city': 'Goa'})
check('an advertiser signs up', st == 200 and r['token'], (st, r))
adv = r['token']
st, me = call('GET', '/auth/me', adv)
check('advertiser account', st == 200 and me['role'] == 'Advertiser', me)
st, _ = call('GET', '/marketplace', adv)
check('advertisers cannot use agent pages (marketplace)', st == 403, st)
st, r = call('POST', '/ads/register', None, {'company': 'X', 'name': 'Y', 'email': 'rosa@bagashack.example', 'phone': '1', 'password': 'Shack@1234'})
check('the same email cannot sign up twice', st == 400, (st, r))

today, later = date.today().isoformat(), (date.today() + timedelta(days=13)).isoformat()
camp = {'name': 'Goa December', 'headline': '20% off seafood dinners in Baga', 'text': 'Show this ad at the shack', 'imageUrl': None, 'linkUrl': 'https://bagashack.example/offer',
        'placements': ['Ticket', 'Website', 'Message'], 'countries': [], 'states': [], 'cities': ['Goa'], 'startDate': today, 'endDate': later, 'pricing': 'Impression', 'budget': 2000}
st, r = call('POST', '/ads/mine', adv, {**camp, 'linkUrl': 'http://bagashack.example'})
check('the link must be https', st == 400 and 'https' in r['message'], (st, r))
st, r = call('POST', '/ads/mine', adv, {**camp, 'placements': []})
check('a placement is needed', st == 400, (st, r))
st, q = call('POST', '/ads/quote', None, {**camp, 'pricing': 'Flat', 'cities': ['Goa', 'Kochi']})
check('flat price = city rate x 2 cities x 2 weeks', st == 200 and q['amount'] == s['flatCityWeek'] * 2 * 2, q)
st, c = call('POST', '/ads/mine', adv, camp)
check('campaign saved as a draft at the admin rate, budget as chosen', st == 200 and c['status'] == 'Draft' and c['rate'] == 300 and c['budget'] == 2000, (st, c))
st, co = call('POST', '/payments/ad-checkout', adv, {'campaignId': c['id']})
check('checkout for the campaign budget', st == 200 and co['amountMinor'] == 200000, (st, co))
st, v = call('POST', '/payments/verify', adv, {'paymentId': co['paymentId'], 'orderId': co['orderId'], 'gatewayPaymentId': 'pay_sim_ad', 'signature': 'simulated-success'})
mine = call('GET', '/ads/mine', adv)[1][0]
check('paid -> waiting for approval', mine['status'] == 'PendingApproval' and mine['paid'] == 2000, (st, mine['status'], mine['paid']))
st, _ = call('POST', f"/admin/ads/campaigns/{c['id']}/review", adv, {'approve': True})
check('an advertiser cannot approve its own ad', st == 403, st)
st, r = call('POST', f"/admin/ads/campaigns/{c['id']}/review", admin, {'approve': True})
check('admin approves: live', st == 200 and r['status'] == 'Active', (st, r))

items = call('GET', '/marketplace?pageSize=200', buyer)[1]['items']
goa = next(i for i in items if i['title'].startswith('Goa Beach Escape'))
manali = next(i for i in items if 'Manali' in (i['origin'] or '') or 'Manali' in i['title'])
st, ad = call('GET', f"/ads/serve?placement=Website&slug=wanderlust&inventory={goa['id']}")
check('a Goa product on an agency website shows the Goa ad', st == 200 and ad and ad['campaignId'] == c['id'] and ad['advertiser'] == 'Baga Beach Shack', (st, ad))
st, none = call('GET', f"/ads/serve?placement=Website&slug=wanderlust&inventory={manali['id']}")
check('a Manali product does not (city targeting)', st == 204, (st, none))
st, none = call('GET', f"/ads/serve?placement=Agent")
check('agent screens are not in this campaign', st == 204, st)
call('GET', f"/ads/serve?placement=Website&slug=wanderlust&inventory={goa['id']}")
mine = call('GET', '/ads/mine', adv)[1][0]
check('one view per person a day, charged per 1,000 views', mine['impressions'] == 1 and abs(mine['spent'] - 0.3) < 0.001, (mine['impressions'], mine['spent']))
st, hdr = call('GET', ad['clickUrl'].replace('/api', ''), raw=True)
check('a click redirects to the advertiser', st == 302 and hdr['Location'] == 'https://bagashack.example/offer', (st, hdr and hdr.get('Location')))
mine = call('GET', '/ads/mine', adv)[1][0]
check('click counted (no charge on per-view pricing)', mine['clicks'] == 1 and abs(mine['spent'] - 0.3) < 0.001, (mine['clicks'], mine['spent']))
st, ag = call('GET', '/ads/agency', buyer)
check('website views and clicks earn the agency nothing (points only for ticket copies)', st == 200 and ag['earned'] == 0 and ag['balance'] == 0, ag)

# A per-click campaign by admin on websites, budget for one click
st, c2 = call('POST', '/admin/ads/campaigns', admin, {**camp, 'name': 'SIM cards', 'headline': 'Free airport SIM', 'cities': [], 'placements': ['Website', 'Agent'], 'pricing': 'Click', 'rate': 10, 'budget': 10,
                                                        'newAdvertiserName': 'TravelSIM', 'newAdvertiserEmail': 'ads@travelsim.example'})
check('admin creates a per-click campaign for a new advertiser: live at once', st == 200 and c2['status'] == 'Active' and c2['rate'] == 10 and c2['advertiser'] == 'TravelSIM', (st, c2))
st, ad2 = call('GET', f"/ads/serve?placement=Agent", buyer)
check('agent screens show the per-click ad (all locations)', st == 200 and ad2['campaignId'] == c2['id'], (st, ad2))
st, ad3 = call('GET', f"/ads/serve?placement=Website&slug=wanderlust&inventory={manali['id']}")
check('a website without a city match shows the all-locations ad', st == 200 and ad3['campaignId'] == c2['id'], (st, ad3))
call('GET', ad3['clickUrl'].replace('/api', ''), raw=True)
c2now = next(x for x in call('GET', '/admin/ads/campaigns', admin)[1] if x['id'] == c2['id'])
check('the click is charged and the used-up budget ends the campaign', c2now['spent'] == 10 and c2now['status'] == 'Ended', (c2now['spent'], c2now['status']))

st, ag = call('PUT', '/ads/agency', buyer, {'optedOut': True})
st2, none = call('GET', f"/ads/serve?placement=Website&slug=wanderlust&inventory={goa['id']}")
check('an agency that switches ads off gets none on its website', st == 200 and ag['optedOut'] and st2 == 204, (st, st2))
call('PUT', '/ads/agency', buyer, {'optedOut': False})

# Sponsored line in the traveller's confirmation (Goa booking confirmed by the supplier)
coastal = login('coastal@demo.m4t')
st, bk = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'Traveller', 'customerPhone': '9000000777', 'payDirect': True, 'travellers': [{'name': 'Traveller'}], 'rate': None})
before = next(x for x in call('GET', '/admin/ads/campaigns', admin)[1] if x['id'] == c['id'])['impressions']
call('POST', f"/bookings/{bk['id']}/confirm", coastal, {'note': None, 'supplierReference': 'GOA1', 'ticketDetails': None, 'attachmentUrl': None})
after = next(x for x in call('GET', '/admin/ads/campaigns', admin)[1] if x['id'] == c['id'])['impressions']
check('the traveller confirmation carries the Goa ad (counted as a view)', after == before + 1, (before, after))
st, ad4 = call('GET', f"/ads/serve?placement=Ticket&booking={bk['id']}", globe)
check('the voucher of a Goa booking shows the Goa ad for the buyer', st == 200 and ad4['campaignId'] == c['id'], (st, ad4))

# Reward points: the issuing agency (Coastal, the seller) earns per ticket, once per booking
ag = call('GET', '/ads/agency', coastal)[1]
check('ticket copy issued with an ad: the issuing agency earns 5 points per ticket', ag['balance'] == 5 and ag['tickets'] == 1 and ag['history'][0]['bookingRef'] == bk['reference'], ag)
call('GET', f"/ads/serve?placement=Ticket&booking={bk['id']}&place=again", coastal)
check('a second copy of the same ticket earns nothing more', call('GET', '/ads/agency', coastal)[1]['balance'] == 5)
check("the buyer's agency earns nothing for the supplier's ticket", call('GET', '/ads/agency', globe)[1]['balance'] == 0)
st, bk2 = call('POST', '/bookings', globe, {'inventoryId': goa['id'], 'quantity': 1, 'customerName': 'T2', 'customerPhone': '9000000778', 'payDirect': True, 'travellers': [{'name': 'T2'}], 'rate': None})
call('GET', f"/ads/serve?placement=Ticket&booking={bk2['id']}", globe)
check('no points before the booking is confirmed (no ticket issued)', call('GET', '/ads/agency', coastal)[1]['balance'] == 5)
st, r = call('POST', '/ads/agency/redeem', coastal, {'points': 5})
check('points below the minimum cannot be used', st == 400, (st, r))
coastal_id = next(x for x in call('GET', '/admin/ads/points', admin)[1] if x['agency'].startswith('Coastal'))['agencyId']
st, _ = call('POST', f'/admin/ads/points/{coastal_id}/adjust', coastal, {'points': 1000, 'note': 'x'})
check('only admin can adjust points', st == 403, st)
st, r = call('POST', f'/admin/ads/points/{coastal_id}/adjust', admin, {'points': 395, 'note': 'Launch bonus'})
row = next(x for x in call('GET', '/admin/ads/points', admin)[1] if x['agencyId'] == coastal_id)
check('admin adds points with a note; admin list shows balance and worth', st == 200 and row['balance'] == 400 and row['balanceValue'] == 200, row)
w0 = call('GET', '/price-service', coastal)[1]['walletBalance']
st, r = call('POST', '/ads/agency/redeem', coastal, {'points': 100})
w1 = call('GET', '/price-service', coastal)[1]['walletBalance']
check('100 points -> Rs 50 on Wallet & Services (services only, no cash)', st == 200 and abs(w1 - w0 - 50) < 0.01 and call('GET', '/ads/agency', coastal)[1]['balance'] == 300, (st, r, w0, w1))
st, r = call('POST', '/ads/agency/redeem', coastal, {'points': 5000})
check('cannot use more points than the balance', st == 400, (st, r))
subs = call('GET', '/subscriptions', coastal)[1]
pq = next((q for q in subs['quotes'] if any(l['label'].startswith('Reward points') for l in q['creditLines'])), None)
check('plan quote takes the points off the price (Rs 150 for 300 points)', pq is not None and pq['pointsCredit'] == 150, subs['quotes'])
st, co = call('POST', '/payments/plan-checkout', coastal, {'plan': pq['tier'], 'cycle': pq['cycle']})
check('checkout charges the price less the points', st == 200 and abs(co['amountMinor'] / 100 - pq['payNow']) < 0.02, (st, co))
call('POST', '/payments/verify', coastal, {'paymentId': co['paymentId'], 'orderId': co['orderId'], 'gatewayPaymentId': 'pay_sim_plan', 'signature': 'simulated-success'})
ag = call('GET', '/ads/agency', coastal)[1]
check('paying for the plan spends the points', ag['balance'] == 0 and ag['history'][0]['kind'] == 'Plan' and ag['history'][0]['value'] == 150, ag['history'][:2])

before_earn = call('GET', '/ads/agency', buyer)[1]['earned']
st, c5 = call('POST', '/admin/ads/campaigns', admin, {**camp, 'name': 'Insurance', 'headline': 'Travel insurance from Rs 99', 'cities': [], 'placements': ['Public'], 'pricing': 'Flat', 'budget': 20000,
                                                        'newAdvertiserName': 'SafeTrip', 'newAdvertiserEmail': 'ads@safetrip.example'})
st2, ad5 = call('GET', '/ads/serve?placement=Public')
check("Marketplace4Travel's own website shows ads (public placement)", st == 200 and st2 == 200 and ad5['campaignId'] == c5['id'], (st, st2, ad5))
check('no agency share on MP4\'s own website', call('GET', '/ads/agency', buyer)[1]['earned'] == before_earn)

st, rep = call('GET', '/admin/ads/report?days=7', admin)
check('admin report: views, clicks, spend, by placement', st == 200 and rep['impressions'] >= 3 and rep['clicks'] == 2 and 'Website' in rep['byPlacement'], rep)
st, rep = call('GET', f"/ads/mine/report?campaign={c['id']}", adv)
check('advertiser report for its own campaign', st == 200 and rep['impressions'] >= 3 and rep['clicks'] == 1, rep)
st, r = call('POST', f"/ads/mine/{c['id']}/pause", adv)
st2, none = call('GET', f"/ads/serve?placement=Website&slug=wanderlust&inventory={goa['id']}&place=x")
check('advertiser pauses: no longer shown', st == 200 and r['status'] == 'Paused' and (st2 == 204 or none['campaignId'] != c['id']), (st, st2))

print('\nFAILURES:', ', '.join(fails) if fails else 'none')
sys.exit(1 if fails else 0)
