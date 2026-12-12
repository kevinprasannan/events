"""Accounts settings (owner, 26 Nov 2026: "accounts also need setting based ... give account to the customer or not, enable export also
which he needs"): the agency's own settings (financial year, tax number, state, voucher prefix, lock date, opening balances, account names,
what posts automatically) and admin's (per-agency access and exports, country tax rules). Run on a normally started API with sample data.
Usage: python tests/api/acctsettingscheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, raw=False):
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (body.decode() if raw else (json.loads(body) if body else None))
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:200]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']
seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
far = '2030-12-31'
today = dt.date.today()

# ---- the agency's own settings ----
st, bs = call('GET', '/accounts/settings', seller)
check('agency reads its accounts settings', st == 200 and bs['autoSales'] is True, (st, bs))
s = {**bs, 'fyStartMonth': 7, 'taxNumber': '33AABCT1234F1Z5', 'state': 'Tamil Nadu', 'voucherPrefix': 'tp-', 'names': {'1010': 'HDFC Bank'},
     'opening': [{'account': '1010', 'debit': 100000, 'credit': 0}, {'account': '1000', 'debit': 5000, 'credit': 0}], 'openingDate': f'{today.year - 1}-07-01'}
st, saved = call('PUT', '/accounts/settings', seller, s)
check('save: financial year July, tax number, state, prefix, a renamed account, opening balances', st == 200 and saved['voucherPrefix'] == 'TP-' and saved['names']['1010'] == 'HDFC Bank', (st, saved))
st, sm = call('GET', '/accounts/summary', seller)
check('financial year start month shown (July)', sm['fyStartMonth'] == 7, sm.get('fyStartMonth'))
chart = call('GET', '/accounts/chart', seller)[1]
check('the renamed account', next(a for a in chart if a['code'] == '1010')['name'] == 'HDFC Bank')
tb = call('GET', f'/accounts/report/trial?currency=INR&from=2000-01-01&to={far}', seller)[1]
cap = next((r for r in tb if r['code'] == '3000'), None)
check('opening balances posted; the difference goes to Owner\'s capital (105,000)', cap and abs(cap['credit'] - 105000) < 0.01 and abs(sum(r['debit'] for r in tb) - sum(r['credit'] for r in tb)) < 0.01, cap)
st, v = call('POST', '/accounts/vouchers', seller, {'date': today.isoformat(), 'kind': 'Expense', 'narration': 'Tea', 'currency': 'INR', 'reference': None,
                                                    'lines': [{'account': '5320', 'debit': 500, 'credit': 0}, {'account': '1000', 'debit': 0, 'credit': 500}]})
check('voucher number carries the prefix (TP-EX-…)', st == 200 and v['number'].startswith('TP-EX-'), (st, v))
call('PUT', '/accounts/settings', seller, {**saved, 'lockedUntil': today.isoformat()})
st, r = call('POST', '/accounts/vouchers', seller, {'date': today.isoformat(), 'kind': 'Expense', 'narration': 'Tea', 'currency': 'INR', 'reference': None,
                                                   'lines': [{'account': '5320', 'debit': 100, 'credit': 0}, {'account': '1000', 'debit': 0, 'credit': 100}]})
check('locked books: a voucher on or before the lock date is refused', st == 400 and 'locked' in json.dumps(r).lower(), (st, r))
check('locked books: a voucher in the locked period can\'t be deleted', call('DELETE', f"/accounts/vouchers/{v['id']}", seller)[0] == 400)
call('PUT', '/accounts/settings', seller, {**saved, 'lockedUntil': None})
check('a read-only staff login can\'t change the settings', call('PUT', '/accounts/settings', login('neha@staff.m4t'), saved)[0] == 403)

# ---- switch off sales posting, then a new sale is not posted until switched on again ----
call('PUT', '/accounts/settings', seller, {**saved, 'autoSales': False})
listing = next(i for i in call('GET', '/inventory', seller)[1] if i['status'] == 'Active' and i['bookingMode'] == 'Online' and i['category'] in ('Activity', 'Sightseeing') and not i.get('useRateCalendar'))
it = call('GET', f"/marketplace/{listing['id']}", buyer)[1]
day = max(listing['startDate'][:10], (today + dt.timedelta(days=5)).isoformat())
rate = None
if (it.get('package') or {}).get('slots'):
    pk = it['package']; rate = {'optionId': '', 'tour': {'slotId': pk['slots'][0]['id'], 'tickets': {t['id']: 1 for t in (pk.get('tickets') or [])[:1]} or None}}
st, b = call('POST', '/bookings', buyer, {'inventoryId': listing['id'], 'quantity': 1, 'travelDate': day, 'travellers': [{'name': 'Ravi'}], 'customerName': 'Ravi', 'customerPhone': '+91 90000 00001', 'notes': None, 'payDirect': False, 'rate': rate})
ref = b.get('reference') if st == 200 else None
check('a confirmed sale on credit', st == 200 and b['status'] == 'Confirmed', (st, b))
day_q = f'/accounts/report/daybook?currency=INR&from=2000-01-01&to={far}&type=Sale'
check('sales posting off: the new sale is not in the books', ref and not any(e['reference'] == ref for e in call('GET', day_q, seller)[1]))
call('PUT', '/accounts/settings', seller, {**saved, 'autoSales': True})
check('switched on again: the missed sale is posted', ref and any(e['reference'] == ref for e in call('GET', day_q, seller)[1]))

# ---- admin: per-agency access and exports, tax rules ----
st, ps = call('GET', '/admin/accounts/settings', admin)
check('admin settings: exports and tax rules by country', st == 200 and set(ps['exports']) == {'csv', 'tally', 'zoho', 'quickbooks'} and ps['taxRules']['IN']['splitInState'], ps)
me_b = call('GET', '/auth/me', buyer)[1]['id']; me_s = call('GET', '/auth/me', seller)[1]['id']
call('PUT', '/admin/accounts/settings', admin, {**ps, 'agencies': {str(me_b): {'enabled': False, 'exports': None}, str(me_s): {'enabled': None, 'exports': ['csv']}}})
st, sb = call('GET', '/accounts/summary', buyer)
check('admin switches Accounts off for one agency', st == 200 and not sb['allowed'] and 'your agency' in (sb['whyNot'] or ''), sb)
st, ss = call('GET', '/accounts/summary', seller)
check('admin allows one agency only the Excel / CSV export', ss['exports'] == ['csv'], ss.get('exports'))
check('a not-allowed export is refused (Tally)', call('GET', f'/accounts/export/tally?currency=INR&from=2000-01-01&to={far}', seller, raw=True)[0] == 403)
check('the allowed export works (CSV)', call('GET', f'/accounts/export/csv?currency=INR&from=2000-01-01&to={far}', seller, raw=True)[0] == 200)
rules = {**ps['taxRules'], 'IN': {'name': 'GST', 'splitInState': False, 'exempt': []}}
call('PUT', '/admin/accounts/settings', admin, {**ps, 'taxRules': rules})
st, ps2 = call('GET', '/admin/accounts/settings', admin)
check('admin tax rule saved (India: no CGST / SGST split)', ps2['taxRules']['IN']['splitInState'] is False, ps2['taxRules'])
call('PUT', '/admin/accounts/settings', admin, ps)  # back as it was
st, mb = call('PUT', '/admin/accounts/book-settings', admin, {'fyStartMonth': 4, 'voucherPrefix': 'MP4-', 'autoSales': True, 'autoPurchases': True, 'autoPayments': True, 'autoOrders': True, 'autoMp4': True})
check("admin: MP4's own book settings", st == 200 and mb['voucherPrefix'] == 'MP4-', (st, mb))
check('agencies can\'t change the platform settings', call('PUT', '/admin/accounts/settings', seller, ps)[0] == 403)
print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
