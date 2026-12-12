"""Support answers from MP4's own help (RAG, 30 Nov 2026): built-in help indexed (keywords + meaning), answers with sources per audience
(public / agency / admin), FAQ add / edit / off / delete, website pages, past tickets, the support chat and tickets answered at once,
Payment help, the website bubble's daily cap, the question log and 👍 / 👎.
Start the API with Ai__Simulated=true (sample data, Development). Usage: python tests/api/kbcheck.py   (M4T_API=http://127.0.0.1:5086 for another copy)
"""
import json, os, sys, urllib.request, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
API = os.environ.get('M4T_API', 'http://127.0.0.1:5082')
fails = []
def check(name, ok, info=None):
    print(('OK   ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {info}'))
    if not ok: fails.append(name)
def call(method, path, token=None, body=None):
    req = urllib.request.Request(API + '/api' + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (kb test)'})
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
ag = login('test.premiumplusapi@test.m4t')
st, r = call('POST', '/admin/knowledge/reindex', admin)
check('update the help: built-in help indexed', st == 200, r)
v = call('GET', '/admin/knowledge', admin)[1]
kinds = {a['kind'] for a in v['articles']}
check('training guide + help articles are in', 'guide' in kinds and 'article' in kinds and len(v['articles']) >= 20, (kinds, len(v['articles'])))
check('every part indexed by meaning (simulated AI)', v['chunks'] > 0 and v['embedded'] == v['chunks'], (v['embedded'], v['chunks']))
check('AI answers available', v['aiOn'], v.get('aiWhy'))
check('agency refused on the admin screen', call('GET', '/admin/knowledge', ag)[0] == 403)

# answers with sources
st, a = call('POST', '/support-ai/ask?channel=payhelp', ag, {'question': 'How do I announce a better deal to my agents?'})
check('agency question answered from the help', st == 200 and a['confident'] and a['sources'], a)
check('… the right article', any('announce' in s['title'].lower() or 'deal' in s['title'].lower() for s in a['sources']), [s['title'] for s in a['sources']])
check('empty question refused', call('POST', '/support-ai/ask', ag, {'question': ' '})[0] == 400)

# audiences: an admin-only FAQ is never used for agencies or visitors
st, f = call('POST', '/admin/knowledge/articles', admin, {'title': 'Zebrafish override procedure', 'body': 'Zebrafish override: MP4 staff only, open the zebrafish panel.', 'audience': 'admin', 'keywords': 'zebrafish', 'active': True})
fid = f['id']
check('admin adds an FAQ', st == 200 and fid)
adm = call('POST', '/support-ai/ask?channel=try', admin, {'question': 'zebrafish override'})[1]
check('admin sees the admin FAQ', any(s['id'] == fid for s in adm['sources']), adm)
aga = call('POST', '/support-ai/ask?channel=payhelp', ag, {'question': 'zebrafish override'})[1]
check('agency never gets the admin FAQ', all(s['id'] != fid for s in aga['sources']), aga['sources'])
pub = call('POST', '/public/support-ai/ask', None, {'question': 'zebrafish override'})[1]
check('visitor never gets the admin FAQ', all(s['id'] != fid for s in pub['sources']), pub['sources'])
st, _ = call('PUT', f'/admin/knowledge/articles/{fid}', admin, {'title': 'Zebrafish override procedure', 'body': 'Zebrafish override: now open to agencies.', 'audience': 'agency', 'keywords': 'zebrafish', 'active': True})
check('edit: audience changed to agencies', st == 200 and any(s['id'] == fid for s in call('POST', '/support-ai/ask?channel=payhelp', ag, {'question': 'zebrafish override'})[1]['sources']))
call('PUT', f'/admin/knowledge/articles/{fid}', admin, {'title': 'Zebrafish override procedure', 'body': 'Zebrafish override: now open to agencies.', 'audience': 'agency', 'keywords': 'zebrafish', 'active': False})
check('switched off → not used', all(s['id'] != fid for s in call('POST', '/support-ai/ask?channel=payhelp', ag, {'question': 'zebrafish override'})[1]['sources']))
built = next(x for x in v['articles'] if x['kind'] == 'article')
check('built-in help can only be switched on / off', call('PUT', f"/admin/knowledge/articles/{built['id']}", admin, {'title': 'x', 'body': 'y', 'audience': built['audience'], 'keywords': None, 'active': True})[0] == 400)
check('delete an FAQ', call('DELETE', f'/admin/knowledge/articles/{fid}', admin)[0] == 200)

# website pages
st, r = call('POST', '/admin/knowledge/pages', admin, {'pages': [{'slug': 'test-kb', 'title': 'Kb test page', 'text': 'Our office in Quokkaville is open Monday to Friday, 9 to 6. Visit us for a coffee and a demo.'}]})
check('website page imported (public)', st == 200 and r['changed'] == 1, r)
pq = call('POST', '/public/support-ai/ask', None, {'question': 'When is the Quokkaville office open?'})[1]
check('visitor answered from the website page', any(s['title'] == 'Kb test page' for s in pq['sources']), pq)

# support chat + tickets answered at once
st, th = call('POST', '/chat/Support/0', ag, {'body': 'How do I connect my own Razorpay to receive payments?'})
msgs = (th or {}).get('messages', [])
check('support chat: MP4 Assistant answers at once', st == 200 and any(m.get('senderRole') == 'Bot' for m in msgs), (st, [m.get('senderName') for m in msgs][-3:]))
st, t = call('POST', '/support/tickets', ag, {'subject': 'Deal announcement', 'message': 'How do I announce a better deal to my agents?'})
check('ticket covered by the help: answered at once, still open', st in (200, 201) and t.get('reply') and 'MP4 assistant (automatic answer' in t['reply'] and t['status'] == 'Pending', t)
st, t2 = call('POST', '/support/tickets', ag, {'subject': 'Strange flicker', 'message': 'The xylophone qwertz gizmo flickers purple when I sneeze.'})
check('ticket the help does not cover: left for MP4 support', st in (200, 201) and not t2.get('reply'), t2)
dr = call('GET', f"/admin/knowledge/draft?ticketId={t2['id']}", admin)[1]
check('admin gets a draft reply for any ticket', isinstance(dr, dict) and dr.get('answer'), dr)
call('POST', f"/admin/tickets/{t2['id']}/reply", admin, {'reply': 'Clear the browser cache (Ctrl+F5) and the flicker stops.', 'close': True})
st, r = call('POST', f"/admin/knowledge/from-ticket/{t2['id']}", admin)
check('a replied ticket added to the help', st == 200, r)
nx = call('POST', '/support-ai/ask?channel=payhelp', ag, {'question': 'xylophone gizmo flickers purple'})[1]
check('… and the next agency gets that answer', any(s['title'] == 'Strange flicker' for s in nx['sources']), nx['sources'])

# Payment help uses the help for how-to questions
st, ph = call('POST', '/payassist', ag, {'message': 'How do I add a staff login for my team?'})
check('Payment help answers a how-to from the help', st == 200 and 'From our help' in (ph.get('text') or ''), (st, (ph or {}).get('text', '')[:120] if isinstance(ph, dict) else ph))

# log, rating, caps
qs = call('GET', '/admin/knowledge/questions?unanswered=false', admin)[1]
check('questions are logged with their channel', {'payhelp', 'public', 'chat', 'ticket'} <= {q['channel'] for q in qs}, sorted({q['channel'] for q in qs}))
check('rate an answer 👍', call('POST', f"/support-ai/rate/{a['questionId']}?helpful=true", ag)[0] == 200)
s = v['settings']
call('PUT', '/admin/knowledge/settings', admin, {**s, 'publicPerIpDaily': 1})
codes = [call('POST', '/public/support-ai/ask', None, {'question': 'What is MP4?'})[0] for _ in range(2)]
check('website bubble: daily cap per IP', 429 in codes, codes)
call('PUT', '/admin/knowledge/settings', admin, {**s, 'public': False})
check('website bubble switched off', call('GET', '/public/support-ai/on')[1]['on'] is False and call('POST', '/public/support-ai/ask', None, {'question': 'hi'})[0] == 409)
call('PUT', '/admin/knowledge/settings', admin, s)
print('\n' + (f'{len(fails)} FAILED: {", ".join(fails)}' if fails else 'ALL OK'))
sys.exit(1 if fails else 0)
