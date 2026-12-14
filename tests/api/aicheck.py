"""AI layer + AI search & requests (owner, 23 Nov 2026). Runs with Ai__Simulated=true (tests/run-suites.sh): rules answer, no provider called.
Admin settings per feature (provider, model, limits), the Claude key stored encrypted, plain words read into filters / a request, limits, usage log."""
import json, sys, urllib.request as u, urllib.error
sys.stdout.reconfigure(encoding='utf-8')
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5082').rstrip('/') + '/api'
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

admin = login('admin@eventgaruda.com', 'Admin@1234'); agent = login('globe@eventgaruda.com'); other = login('buyer@eventgaruda.com')
st, s = call('GET', '/admin/ai/settings', admin)
check('admin: the AI features (the trip planner went with the travel products), test mode on', st == 200 and [f['key'] for f in s['features']] == ['search', 'writer', 'assistant', 'insights', 'support', 'translate'] and s['simulated'], (st, s))

st, k = call('PUT', '/admin/ai/settings', admin, {'features': s['features'], 'claudeKey': 'sk-ant-test-123456789abcd', 'clearClaudeKey': False})
check('Claude key saved encrypted (only the last 4 shown)', st == 200 and k['claudeKeySet'] and k['claudeKeyLast4'] == 'abcd' and 'sk-ant' not in json.dumps(k), k)
feats = [{**f, 'provider': 'Claude', 'model': 'claude-haiku-5-5', 'perAgencyDaily': 3} if f['key'] == 'search' else f for f in k['features']]
st, k = call('PUT', '/admin/ai/settings', admin, {'features': feats, 'claudeKey': None, 'clearClaudeKey': False})
srch = next(f for f in k['features'] if f['key'] == 'search')
check('per feature: provider Claude, model, limit; the key stays', srch['provider'] == 'Claude' and srch['model'] == 'claude-haiku-5-5' and srch['perAgencyDaily'] == 3 and k['claudeKeySet'], srch)

st, stat = call('GET', '/ai/status', agent)
check('agent: AI search available', st == 200 and stat['search'] is None, stat)
st, p = call('POST', '/ai/parse', agent, {'text': '4 tickets for the Goa music festival in Dec, under 20k, VIP if possible'})
check('plain words read into a request: event, Goa, 4 tickets, budget 20,000', st == 200 and p['category'] == 'Event' and p['destination'] == 'Goa'
      and p['quantity'] == 4 and p['adults'] == 4 and p['budget'] == 20000 and p['travelDate'], p)
check('a summary to show the agent', 'Goa' in p.get('summary', ''), p.get('summary'))
st, p2 = call('POST', '/ai/parse', agent, {'text': 'Need comedy show seats in Dubai for 6 people, even a flight or hotel word stays an event'})
check('only the products on: still an event, in Dubai, 6 guests', st == 200 and p2['category'] == 'Event' and p2['destination'] == 'Dubai' and p2['quantity'] == 6, p2)
st, e = call('POST', '/ai/parse', agent, {'text': 'x'})
check('too short: asked for more', st == 400)
call('POST', '/ai/parse', agent, {'text': 'Kerala concert, family of 4'})
st, e = call('POST', '/ai/parse', agent, {'text': 'Mumbai comedy night for 4'})
check('daily limit per agency (3) reached', st == 409 and '3 AI requests' in e['message'], (st, e))
st, p3 = call('POST', '/ai/parse', other, {'text': 'Bengaluru stand-up, 2 seats'})
check('another agency still has its own limit', st == 200, (st, p3))
st, e = call('POST', '/ai/parse', admin, {'text': 'Goa festival passes'})
check('admins do not use the agent AI search', st == 403)

st, us = call('GET', '/admin/ai/usage', admin)
check('every AI call is logged (agency, feature, provider)', st == 200 and len([x for x in us if x['feature'] == 'search']) >= 4 and any(x['agency'] == 'Globe Event Tickets' for x in us), us[:2])

off = [{**f, 'enabled': False} if f['key'] == 'search' else f for f in k['features']]
call('PUT', '/admin/ai/settings', admin, {'features': off, 'claudeKey': None, 'clearClaudeKey': False})
st, stat = call('GET', '/ai/status', other)
st2, e = call('POST', '/ai/parse', other, {'text': 'Goa festival passes'})
check('switched off: status says why, parse refused', stat['search'] and 'switched off' in stat['search'] and st2 == 409, (stat, st2))
on = [{**f, 'enabled': True, 'perAgencyDaily': 30} if f['key'] == 'search' else f for f in k['features']]
st, k = call('PUT', '/admin/ai/settings', admin, {'features': on, 'claudeKey': None, 'clearClaudeKey': True})
check('Claude key removed', st == 200 and not k['claudeKeySet'])

# ---- ChatGPT (OpenAI) as a third provider ----
f3 = [{**f, 'provider': 'OpenAI', 'model': ''} if f['key'] == 'writer' else f for f in k['features']]
st, o = call('PUT', '/admin/ai/settings', admin, {'features': f3, 'claudeKey': None, 'clearClaudeKey': False, 'openAiKey': 'sk-test-openai-key-9876', 'clearOpenAiKey': False})
check('ChatGPT key saved encrypted (last 4 shown) and chosen for a feature', st == 200 and o['openAiKeySet'] and o['openAiKeyLast4'] == '9876'
      and next(f for f in o['features'] if f['key'] == 'writer')['provider'] == 'OpenAI' and 'sk-test' not in json.dumps(o), (st, o))
st, o = call('PUT', '/admin/ai/settings', admin, {'features': o['features'], 'claudeKey': None, 'clearClaudeKey': False, 'openAiKey': None, 'clearOpenAiKey': True})
check('ChatGPT key removed', st == 200 and not o['openAiKeySet'], o.get('openAiKeySet'))

# ---- Both AI keys on the AI page (the Gemini key is the same one the scanner uses) ----
st, g = call('PUT', '/admin/ai/settings', admin, {'features': k['features'], 'claudeKey': None, 'clearClaudeKey': False, 'geminiKey': 'AIzaTEST-key-0000wxyz', 'clearGeminiKey': False})
check('Gemini key saved on the AI page (last 4 shown)', st == 200 and g['geminiKeySet'] and g['geminiKeyLast4'] == 'wxyz', (st, g))
st, kk = call('GET', '/admin/keys', admin)
check('the scanner settings see the same Gemini key', st == 200 and kk['geminiApiKey']['set'], kk and kk.get('geminiApiKey'))
st, g = call('PUT', '/admin/ai/settings', admin, {'features': k['features'], 'claudeKey': None, 'clearClaudeKey': False, 'geminiKey': None, 'clearGeminiKey': True})
check('Gemini key removed from the screen (the server key, if any, applies again)', st == 200 and g.get('geminiKeyLast4') != 'wxyz', g.get('geminiKeyLast4'))

print('\n' + ('ALL OK' if not fails else f'{len(fails)} FAILED: {fails}'))
sys.exit(1 if fails else 0)
