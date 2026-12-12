"""Every product: each listing on sale (Marketplace) can be found in Search (owner, 27 Nov 2026: "check all the product once").
Run on a normally started API with sample data: python tests/api/searchallcheck.py [login]. A fixed-date holiday may be reported when
its place offers "any date" (the check tries a few dates only).
"""
import json, sys, datetime as dt, urllib.request as u, urllib.error
B='http://127.0.0.1:5082/api'
def call(m,p,t=None,b=None):
    h={'Content-Type':'application/json','X-M4T-Own':'1'}
    if t:h['Authorization']='Bearer '+t
    r=u.Request(B+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers=h)
    try:
        with u.urlopen(r,timeout=120) as x: return json.loads(x.read())
    except urllib.error.HTTPError as e: return {'_err':e.code,'_msg':e.read()[:200]}
who=sys.argv[1] if len(sys.argv)>1 else 'test.basic@test.m4t'
t=call('POST','/auth/login',b={'identifier':who,'password':'Demo@1234'})['token']
names={2:'Hotel',3:'Holidays',4:'Bus',5:'Car',6:'Visa',7:'Activity',8:'Sightseeing',9:'Helicopter',10:'Cruise',11:'Event',12:'Insurance',13:'Rail',14:'Charter',15:'Mice',16:'AirportService'}
today=dt.date.today()
for cat,name in names.items():
    browse=call('GET',f'/marketplace?category={cat}&pageSize=60',t)
    items=browse.get('items',[])
    on_sale={i['id']:i['title'][:40] for i in items}
    found=set()
    if cat==11: found={e['inventoryId'] for e in call('POST','/search/events',t,{})['events']}
    elif cat==10: found={c['inventoryId'] for c in call('POST','/search/cruises',t,{'guests':2}).get('cruises',[])}
    elif cat==4:
        o=call('GET',f'/search/options?category={cat}',t)
        for r in o.get('routes',[]):
            for d in (r['dates'] or [str(today+dt.timedelta(days=k)) for k in (1,7,30)])[:10]:
                res=call('POST','/search/buses',t,{'from':r['from'],'to':r['to'],'date':str(d)[:10],'seats':1})
                found|={b['inventoryId'] for b in res.get('buses',[])}
    else:
        o=call('GET',f'/search/options?category={cat}',t)
        if '_err' in o: print(name,'options error',o); continue
        targets=[('route',r) for r in o.get('routes',[])]+[('place',p) for p in o.get('places',[])]
        for kind,x in targets:
            dates=x['dates'] or [str(today+dt.timedelta(days=k)) for k in (1,7,14,30,60)]
            for d in dates[:12]:
                body={'category':cat,'date':str(d)[:10],'nights':1,'quantity':1}
                if kind=='route': body.update({'from':x['from'],'to':x['to']})
                else: body['place']=x['value']
                res=call('POST','/search',t,body)
                for g in res.get('results',[]):
                    for of in g.get('offers',[]): found.add(of['inventoryId'])
                    found.add(g.get('inventoryId')) if g.get('inventoryId') else None
    missing={k:v for k,v in on_sale.items() if k not in found}
    print(f"{name:14} on sale {len(on_sale):3}  in search {len(found & set(on_sale)):3}  missing: {missing if missing else '-'}")
