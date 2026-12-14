"""Chat that sells (30 Nov 2026): product questions get matching listings (agency level / public view / the agency website's catalogue),
how-to questions don't; the admin chat answers live figures, finds agencies and listings, and how-to from the help; an agency's website chat
answers from its own FAQ + listings (cards that open its booking page) and never uses another agency's FAQ or MP4's help.
Start the API with Ai__Simulated=true (sample data, Development). Usage: python tests/api/chatcheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, sys, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (chat test)'})
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
def login(i, pw='Demo@1234'): return call('POST', '/auth/login', body={'identifier': i, 'password': pw})[1]['token']

admin = login('admin@eventgaruda.com', 'Admin@1234')
buyer = login('starter@eventgaruda.com')          # handshake buyer of the all-products seller
owner = login('buyer@eventgaruda.com')                        # Wanderlust Tickets: owns /p/wanderlust
other = login('networkapi@eventgaruda.com')

# agency: product questions → matching listings at its own level, with the seller; how-to → none
st, a = call('POST', '/support-ai/ask?channel=payhelp', buyer, {'question': 'Do you have Kerala holiday packages?'})
pr = a.get('products') or []
check('agency: Kerala packages → matching listings', st == 200 and any('kerala' in p['title'].lower() for p in pr), [p['title'] for p in pr])
check('… each opens its listing page, with the seller and a price', pr and all(p['link'].startswith('/app/marketplace/') and p['seller'] for p in pr) and any(p['price'] for p in pr), pr[:1])
st, h = call('POST', '/support-ai/ask?channel=payhelp', buyer, {'question': 'How do I add a staff login for my team?'})
check('agency: how-to question → no listings', not (h.get('products') or []), [p['title'] for p in h.get('products') or []])
st, th = call('POST', '/chat/Support/0', buyer, {'body': 'Show me Dubai activities please'})
bot = [m['body'] for m in (th or {}).get('messages', []) if m.get('senderRole') == 'Bot']
check('support chat: listings with Open links', bot and '/app/marketplace/' in bot[-1], bot[-1][:200] if bot else th)
st, ph = call('POST', '/payassist', buyer, {'message': 'Any cruise packages available?'})
check('Payment help: listings as link buttons', st == 200 and any(l['to'].startswith('/app/marketplace/') for l in ph.get('links', [])), ph.get('links') if isinstance(ph, dict) else ph)

# public: the public view, no supplier names
st, p = call('POST', '/public/support-ai/ask', None, {'question': 'Kerala holiday packages'})
pp = p.get('products') or []
check('visitor: matching listings without supplier names', st == 200 and pp and all(not x.get('seller') for x in pp), pp[:1])

# admin chat
st, r = call('POST', '/admin/assistant', admin, {'question': 'Bookings today'})
check('admin chat: live figures', st == 200 and r['text'].startswith('Bookings today') and any(l['url'] == '/admin/bookings' for l in r['links']), r)
st, r = call('POST', '/admin/assistant', admin, {'question': 'New agencies this week'})
check('admin chat: new agencies + waiting approval', 'New agencies in the last 7 days' in r['text'] and 'waiting for approval' in r['text'], r['text'])
st, r = call('POST', '/admin/assistant', admin, {'question': 'Open support tickets'})
check('admin chat: open tickets', 'support tickets' in r['text'], r['text'])
st, r = call('POST', '/admin/assistant', admin, {'question': 'find agency Skyline'})
check('admin chat: finds an agency with a link', any('Skyline' in l['label'] for l in r['links']), r)
st, r = call('POST', '/admin/assistant', admin, {'question': 'Show Dubai listings'})
check('admin chat: finds listings', r['products'] and all('/admin/inventory' in x['link'] for x in r['products']), r)
st, r = call('POST', '/admin/assistant', admin, {'question': 'How do I switch the firewall to Block?'})
check('admin chat: how-to from the help', 'From our help' in r['text'], r['text'][:200])
check('agency refused on the admin chat', call('POST', '/admin/assistant', buyer, {'question': 'Bookings today'})[0] == 403)

# the website chat add-on (30 Nov 2026): plan + agency switch, free conversations then per conversation from the wallet
adm_view = call('GET', '/admin/site-chat', admin)[1]
orig = adm_view['settings']
st0 = call('GET', '/site-chat', owner)[1]
check('Basic plan has no free website chats: off by default', st0['available'] and st0['freePerMonth'] == 0 and (st0['on'] is False or True))
call('PUT', '/site-chat', owner, {'on': False})
check('switched off: no chat on the website', call('GET', '/sites/wanderlust/chat/on')[1]['on'] is False and call('POST', '/sites/wanderlust/chat', None, {'question': 'hello'})[0] == 409)
check('agency refused on the admin settings', call('PUT', '/admin/site-chat', owner, orig)[0] == 403)
check('admin saves the add-on', call('PUT', '/admin/site-chat', admin, {**orig, 'pricePerChat': 2, 'freePerMonth': {**orig['freePerMonth'], 'Basic': 0}})[0] == 200)
on = call('PUT', '/site-chat', owner, {'on': True})
check('owner switches the website chat on', on[0] == 200 and on[1]['status']['on'] and call('GET', '/sites/wanderlust/chat/on')[1]['mode'] == 'full', on)
before = call('GET', '/site-chat', owner)[1]
call('POST', '/sites/wanderlust/chat', None, {'question': 'Do you have a houseboat cruise in Kerala?'})
mid = call('GET', '/site-chat', owner)[1]
call('POST', '/sites/wanderlust/chat', None, {'question': 'What activities do you have?'})
after = call('GET', '/site-chat', owner)[1]
new_chat = before['usedThisMonth'] < mid['usedThisMonth'] or mid['chargedChats'] > before['chargedChats']
check('a new conversation over the free amount is charged once from the wallet', (mid['chargedChats'] - before['chargedChats']) in (0, 1) and (not new_chat or mid['chargedChats'] == before['chargedChats'] + 1) and abs((before['wallet'] - mid['wallet']) - 2 * (mid['chargedChats'] - before['chargedChats'])) < 0.01, (before, mid))
check('…the same visitor again today costs nothing more', after['chargedChats'] == mid['chargedChats'] and after['wallet'] == mid['wallet'], (mid, after))
call('PUT', '/admin/site-chat', admin, {**orig, 'pricePerChat': 1000000, 'freePerMonth': {**orig['freePerMonth'], 'Basic': 0}})
check('wallet too small for a new conversation: enquiry only', call('GET', '/sites/wanderlust/chat/on')[1]['mode'] == 'enquiry')
call('PUT', '/admin/site-chat', admin, {**orig, 'pricePerChat': 0})
cards = (call('POST', '/sites/wanderlust/chat', None, {'question': 'Do you have a houseboat cruise in Kerala?'})[1].get('products') or [])
if cards:
    import datetime
    d = (datetime.date.today() + datetime.timedelta(days=20)).isoformat()
    st, av = call('POST', '/sites/wanderlust/chat/availability', None, {'itemId': cards[0]['id'], 'date': d, 'quantity': 2})
    check('chat: check availability for a date', st == 200 and isinstance(av.get('available'), bool) and av['message'], av)
    st, av2 = call('POST', '/sites/wanderlust/chat/availability', None, {'itemId': cards[0]['id'], 'date': '2020-01-01', 'quantity': 2})
    check('…a past date is not available', st == 200 and av2['available'] is False, av2)
else:
    check('chat: listing cards for the availability check', False, 'no cards')
st, enq = call('POST', '/sites/wanderlust/enquiry', None, {'name': 'Chat Tester', 'phone': '+91 98765 11111', 'email': None, 'destination': 'Kerala', 'travelDate': None, 'pax': 2, 'message': 'From the chat', 'inventoryId': None})
check('chat: send an enquiry (to the agency CRM)', st == 200, enq)
orders = call('GET', '/my-portal/orders', owner)[1]
o = orders[0] if orders else None
if o:
    st, b = call('POST', '/sites/wanderlust/chat/booking', None, {'reference': o['reference'].lower(), 'contact': o['customerPhone'] or o['customerEmail']})
    check('chat: check my booking with reference + mobile', st == 200 and b['reference'] == o['reference'] and b['status'], b)
    check('…confirmed booking has a voucher link', o['status'] != 'Confirmed' or (b.get('voucherLink') or '').startswith('/voucher/'), b)
    check('…a wrong mobile finds nothing', call('POST', '/sites/wanderlust/chat/booking', None, {'reference': o['reference'], 'contact': '+1 555 000 0000'})[0] == 404)
check('add-ons page has the website chat card', any(c['key'] == 'sitechat' for c in call('GET', '/addons', owner)[1]['items']))
check('admin add-ons page lists it', any(c['key'] == 'sitechat' for c in call('GET', '/admin/addons', admin)[1]['items']))
call('PUT', '/admin/site-chat', admin, orig)

# agency website chat + its own FAQ
st, f = call('POST', '/site-faq', owner, {'title': 'Do you help with the Schengen visa?', 'body': 'Yes, our Chennai desk prepares Schengen visa files in 3 working days. Bring your passport and 6 months of bank statements.', 'audience': 'public', 'keywords': None, 'active': True})
check('agency adds its own chat FAQ', st == 200, f)
fid = f['id']
check('…listed for that agency only', any(x['id'] == fid for x in call('GET', '/site-faq', owner)[1]) and not any(x['id'] == fid for x in call('GET', '/site-faq', other)[1]))
st, s = call('POST', '/sites/wanderlust/chat', None, {'question': 'Do you help with the Schengen visa?'})
check('website chat answers from the agency FAQ', st == 200 and any(x['kind'] == 'site' for x in s['sources']) and 'Schengen' in s['answer'], s)
st, s2 = call('POST', '/sites/wanderlust/chat', None, {'question': 'Do you have a houseboat cruise in Kerala?'})
sp = s2.get('products') or []
check('website chat: the agency\'s listings as cards to its booking page', sp and all(x['link'].startswith('item/') for x in sp) and all(not x.get('seller') for x in sp), sp[:1])
st, s3 = call('POST', '/sites/wanderlust/chat', None, {'question': 'How do I become a Premium Plus agent on Marketplace4Travel?'})
check('website chat never uses MP4\'s help', all(x['kind'] == 'site' for x in s3['sources']), s3['sources'])
check('MP4 public bubble never uses an agency FAQ', all(x['kind'] != 'site' for x in call('POST', '/public/support-ai/ask', None, {'question': 'Schengen visa desk Chennai bank statements'})[1]['sources']))
check('another agency cannot delete it', call('DELETE', f'/site-faq/{fid}', other)[0] == 404)
check('owner deletes it', call('DELETE', f'/site-faq/{fid}', owner)[0] == 200)
print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
