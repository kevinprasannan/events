"""Accounts (owner, 25 Nov 2026: "small accounting software, all levels: admin different, buyer, buyer and seller, website white label, all
country logics"; chose double-entry, all reports, built-in tax rules + admin control, Excel / Tally / Zoho / QuickBooks exports).
Run on a normally started API with sample data: python tests/api/accountscheck.py
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = 'http://localhost:5082/api'
fails = []
def call(m, p, t=None, b=None, raw=False):
    h = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})}
    r = u.Request(B + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try:
        with u.urlopen(r, timeout=60) as res:
            body = res.read(); return res.status, (body.decode('utf-8') if raw else (json.loads(body) if body else None))
    except urllib.error.HTTPError as e:
        body = e.read()
        try: return e.code, json.loads(body) if body else None
        except Exception: return e.code, body.decode()[:300]
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', b={'identifier': i, 'password': pw})[1]['token']

seller = login('test.premiumplusapi@test.m4t'); buyer = login('test.basic@test.m4t'); admin = login('admin@marketplace4travel.com', 'Admin@1234')
far = '2030-12-31'
st, s = call('GET', '/accounts/summary', seller)
check('seller: books fill themselves from its sales (entries, income, receivable)', st == 200 and s['allowed'] and s['entries'] > 0 and s['income'] > 0, (st, s))
st, tb = call('GET', f'/accounts/report/trial?currency=INR&from=2020-01-01&to={far}', seller)
dr = sum(r['debit'] for r in tb); cr = sum(r['credit'] for r in tb)
check('trial balance: debits = credits', st == 200 and abs(dr - cr) < 0.01 and dr > 0, (dr, cr))
st, bs = call('GET', f'/accounts/report/bs?currency=INR&to={far}', seller)
check('balance sheet balances (assets = liabilities + equity incl. profit)', st == 200 and abs(bs['totalAssets'] - bs['totalLiabilities'] - bs['totalEquity']) < 0.01, bs and (bs['totalAssets'], bs['totalLiabilities'], bs['totalEquity']))
st, pl = call('GET', f'/accounts/report/pl?currency=INR&from=2020-01-01&to={far}', seller)
check('profit & loss: sales income', st == 200 and any(r['code'] == '4000' and r['balance'] > 0 for r in pl['income']), pl)
st, tax = call('GET', f'/accounts/report/tax?currency=INR&from=2020-01-01&to={far}', seller)
labels = [r['label'] for r in tax['rows']] if st == 200 else []
check('India GST: output tax split CGST + SGST (same state) or IGST (other state)', st == 200 and any(l.startswith(('CGST', 'IGST')) for l in labels), labels)
check('CGST and SGST come in equal pairs', all(l.replace('CGST', 'SGST') in labels for l in labels if l.startswith('CGST')), labels)

# The same booking appears in both books: a sale for the seller, a purchase for the buyer.
st, sb = call('GET', f'/accounts/report/daybook?currency=INR&from=2020-01-01&to={far}&type=Sale', seller)
st2, bb = call('GET', f'/accounts/report/daybook?currency=INR&from=2020-01-01&to={far}&type=Purchase', buyer)
refs = {e['reference'] for e in sb} & {e['reference'] for e in bb}
check('a booking is a sale in the seller\'s books and a purchase in the buyer\'s', st == 200 and st2 == 200 and len(refs) > 0, (len(sb), len(bb)))
st, rec = call('GET', f'/accounts/report/receivables?currency=INR&to={far}', seller)
st2, pay = call('GET', f'/accounts/report/payables?currency=INR&to={far}', buyer)
check('receivables (seller) and payables (buyer) with ageing', st == 200 and st2 == 200 and isinstance(rec, list) and isinstance(pay, list), (rec, pay))

# Manual voucher: an expense, must balance.
st, bad = call('POST', '/accounts/vouchers', seller, {'date': dt.date.today().isoformat(), 'kind': 'Expense', 'narration': 'Rent', 'currency': 'INR', 'reference': None,
                                                      'lines': [{'account': '5310', 'debit': 25000, 'credit': 0, 'partyName': 'Landlord'}, {'account': '1010', 'debit': 0, 'credit': 20000, 'partyName': None}]})
check('a voucher that does not balance is refused', st == 400 and 'equal' in json.dumps(bad), (st, bad))
st, v = call('POST', '/accounts/vouchers', seller, {'date': dt.date.today().isoformat(), 'kind': 'Expense', 'narration': 'Office rent November', 'currency': 'INR', 'reference': 'RENT-11',
                                                    'lines': [{'account': '5310', 'debit': 25000, 'credit': 0, 'partyName': 'Landlord'}, {'account': '1010', 'debit': 0, 'credit': 25000, 'partyName': None}]})
check('expense voucher saved', st == 200 and v['manual'] and v['kind'] == 'Expense', (st, v))
st, led = call('GET', f'/accounts/report/ledger?currency=INR&from=2020-01-01&to={far}&account=5310', seller)
check('rent ledger shows the voucher', st == 200 and led['closing'] >= 25000, (st, led))
st, acc = call('POST', '/accounts/chart', seller, {'name': 'HDFC current account', 'type': 'Asset', 'isBank': True})
check('a bank account can be added', st == 200 and acc['isBank'], (st, acc))
st, _ = call('DELETE', f"/accounts/vouchers/{v['id']}", seller)
check('a manual voucher can be deleted', st == 200)
auto = next((e for e in sb if not e['manual']), None)
st, r = call('DELETE', f"/accounts/vouchers/{auto['id']}", seller) if auto else (0, None)
check('an automatic entry cannot be deleted', st == 400, (st, r))

# Exports
for fmt, want in (('csv', 'Date,Number'), ('tally', '<ENVELOPE>'), ('zoho', 'Journal Date'), ('quickbooks', 'JournalNo')):
    st, body = call('GET', f'/accounts/export/{fmt}?currency=INR&from=2020-01-01&to={far}', seller, raw=True)
    check(f'export {fmt}', st == 200 and want in body and len(body.splitlines()) > 2, (st, body[:120] if isinstance(body, str) else body))

# MP4's books (admin) and access
st, m = call('GET', '/admin/accounts/summary', admin)
check("admin: MP4's own books open", st == 200 and m['allowed'] and m['book'] == 'Marketplace4Travel', (st, m))
st, mtb = call('GET', f'/admin/accounts/report/trial?currency=INR&from=2020-01-01&to={far}', admin)
check("MP4 trial balance balances", st == 200 and abs(sum(r['debit'] for r in mtb) - sum(r['credit'] for r in mtb)) < 0.01, mtb)
check('agencies cannot open MP4\'s books', call('GET', '/admin/accounts/summary', seller)[0] == 403)
st, sset = call('GET', '/admin/accounts/settings', admin)
check('admin settings: MP4 tax rates per country (IN 18, AE 5, US 0)', st == 200 and sset['mp4TaxRate'].get('IN') == 18 and sset['mp4TaxRate'].get('AE') == 5, sset)
plans = [p for p in sset['plans'] if p != 'Basic']
call('PUT', '/admin/accounts/settings', admin, {**sset, 'plans': plans})
st, s2 = call('GET', '/accounts/summary', buyer)
check('admin can keep Accounts off a plan (Basic)', st == 200 and not s2['allowed'] and s2['whyNot'], s2)
call('PUT', '/admin/accounts/settings', admin, sset)
# Idempotent: opening again posts nothing twice.
n1 = call('GET', '/accounts/summary', seller)[1]['entries']; n2 = call('GET', '/accounts/summary', seller)[1]['entries']
check('posting is idempotent (no duplicates on reopening)', n1 == n2, (n1, n2))

print('\n' + (f'{len(fails)} FAILED: ' + ', '.join(fails) if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
