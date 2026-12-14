import json,urllib.request as u
B='http://localhost:5082/api'
def call(m,p,t=None,b=None):
    r=u.Request(B+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+t} if t else {})})
    return json.load(u.urlopen(r))
t=call('POST','/auth/login',b={'identifier':'skyline@eventgaruda.com','password':'Demo@1234'})['token']
d=call('GET','/dashboard',t); print('alerts',d['stockAlerts'])
inv=call('GET','/inventory',t)
x=[i for i in inv if i['title'].startswith('DEL → DXB')][0]
print(x['availableQuantity'],x['lowStock'],x['lowStockLevel'],x['purchaseCost'])
p=call('GET',f"/inventory/{x['id']}/performance",t)
print({k:v for k,v in p.items() if k!='timeline'}); print(p['timeline'])
n=call('GET','/notifications',t); print([ (z['title'],z['message']) for z in (n if isinstance(n,list) else n.get('items',[]))][:3])
g=[i for i in inv if i['title'].startswith('DEL → GOI')][0]
print(call('GET',f"/inventory/{g['id']}/performance",t)['outlook'])
t2=call('POST','/auth/login',b={'identifier':'liberty@eventgaruda.com','password':'Demo@1234'})['token']
li=call('GET','/inventory',t2)[0]; pp=call('GET',f"/inventory/{li['id']}/performance",t2); print('resale',pp['outlook'],pp['revenue'],pp['resaleCost'],pp['profit'])
t3=call('POST','/auth/login',b={'identifier':'coastal@eventgaruda.com','password':'Demo@1234'})['token']
h=[i for i in call('GET','/inventory',t3) if i['useRateCalendar']][0]; ph=call('GET',f"/inventory/{h['id']}/performance",t3); print('cal',ph['outlook'],ph['totalUnits'],ph['availableUnits'],ph['breakEvenUnits'],ph['lowStockLevel'])
