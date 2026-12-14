"""Customer-type pricing: Mine / My agent / Handshake / Open."""
import json, urllib.request, urllib.error, datetime
import evkit as ev

B = "http://localhost:5082/api"
fails = []

def call(method, path, token=None, body=None):
    h = {"Content-Type": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=h)
    try:
        with urllib.request.urlopen(req) as r: s, t = r.status, r.read()
    except urllib.error.HTTPError as e: s, t = e.code, e.read()
    try: return s, (json.loads(t) if t else None)
    except Exception: return s, t

def check(name, cond, info=""):
    print(("OK  " if cond else "FAIL"), name, "" if cond else info)
    if not cond: fails.append(name)

def login(e, p="Demo@1234"): return call("POST", "/auth/login", body={"identifier": e, "password": p})[1]["token"]

sky, buyer, coastal, globe, him = login("skyline@eventgaruda.com"), login("buyer@eventgaruda.com"), login("coastal@eventgaruda.com"), login("globe@eventgaruda.com"), login("himalaya@eventgaruda.com")

# Skyline creates a listing with 4 explicit prices
def ONE(price, cap=10):   # one show in 30 days, a standing floor
    return {"eventType": "Concert", "organiser": "Skyline Live", "venueName": "Test Arena", "city": "Delhi", "venueKind": "Hall",
            "sections": [{"id": "F", "name": "Floor", "kind": "Standing", "x": 10, "y": 10, "w": 80, "h": 60, "price": price, "capacity": cap}],
            "shows": [{"id": "", "start": f"{(datetime.date.today() + datetime.timedelta(days=30)).isoformat()}T20:00"}], "maxPerOrder": 10, "holdMinutes": 10}
st, inv = call("POST", "/inventory", sky, {
    "category": "Event", "title": "TEST Delhi arena night", "origin": "", "destination": "", "startDate": None, "totalQuantity": 1, "netPrice": 0,
    "visibility": "Marketplace", "bookingMode": "Online", "apiDistribution": True, "attributes": {}, "event": ONE(10000),
    "agentMarkupType": "Fixed", "agentMarkup": 500, "handshakeMarkupType": "Fixed", "handshakeMarkup": 1000,
    "openMarkupType": "Percent", "openMarkup": 15})
check("listing with 4 prices", st == 201 and inv["prices"] == {"mine": 10000, "myAgent": 10500, "handshake": 11000, "open": 11500}, inv.get("prices") if isinstance(inv, dict) else inv)

show = ev.event_of(sky, inv["id"])["shows"][0] if st == 201 else {"id": "", "start": ""}
def BK(n): return {"inventoryId": inv["id"], "quantity": n, "travelDate": show["start"][:10], "travellers": [{"name": f"Guest {k}"} for k in range(n)],
                   "rate": {"optionId": "event", "guided": False, "extras": [], "event": {"showId": show["id"], "seats": [], "standing": {"F": n}}}}

def price_for(tok):
    return call("GET", f"/marketplace/{inv['id']}", tok)[1]

# Buyer is connected to Skyline as Handshake (seed)
p = price_for(buyer)
check("handshake buyer gets Handshake price", p["price"] == 11000 and p["priceTier"] == "Handshake", (p["price"], p["priceTier"]))
# Globe has a pending request with Skyline -> Open price
p = price_for(globe)
check("unknown agent gets Open price", p["price"] == 11500 and p["priceTier"] == "Open", (p["price"], p["priceTier"]))
p = price_for(sky)
check("seller sees Mine price", p["price"] == 10000 and p["priceTier"] == "Own", (p["price"], p["priceTier"]))

# Seller re-classifies buyer as My agent
conns = call("GET", "/connections?role=buyers", sky)[1]
c = next(x for x in conns if x["buyer"]["agencyName"] == "Wanderlust Tickets")
call("PUT", f"/connections/{c['id']}/terms", sky, {"markupType": "Fixed", "markupValue": 0, "creditLimit": c["creditLimit"], "kind": "MyAgent"})
p = price_for(buyer)
check("my agent gets My-agent price", p["price"] == 10500 and p["priceTier"] == "MyAgent", (p["price"], p["priceTier"]))

# Extra per-agent markup stacks on top
call("PUT", f"/connections/{c['id']}/terms", sky, {"markupType": "Fixed", "markupValue": 250, "creditLimit": c["creditLimit"], "kind": "MyAgent"})
p = price_for(buyer)
check("extra markup on top of tier", p["price"] == 10750, p["price"])

# Booking records tier, own price and margin
_, bk = call("POST", "/bookings", buyer, BK(2))
_, sb = call("GET", f"/bookings/{bk['id']}", sky)
check("booking: tier + own price + margin", sb["customerTier"] == "MyAgent" and sb["unitNet"] == 10000 and sb["unitMarkup"] == 750 and sb["totalAmount"] == 21500, (sb["customerTier"], sb["unitNet"], sb["unitMarkup"], sb["totalAmount"]))

# Open buyer request uses Open price
_, ob = call("POST", "/bookings", globe, BK(1))
check("open request at Open price", ob["unitPrice"] == 11500 and ob["customerTier"] == "Open", (ob["unitPrice"], ob["customerTier"]))

# In-house uses Mine
_, ih = call("POST", "/bookings", sky, BK(1))
check("in-house at Mine price", ih["unitPrice"] == 10000 and ih["customerTier"] == "Own", (ih["unitPrice"], ih["customerTier"]))

# Invited agent defaults to My agent
_, inv2 = call("POST", "/connections/invite", coastal, {"identifier": "cityshows@eventgaruda.com", "markupType": "Fixed", "markupValue": 0, "creditLimit": 10000})
check("invite defaults to My agent", inv2["kind"] == "MyAgent", inv2.get("kind"))

# Himalaya invited Wanderlust in seed -> MyAgent
him_conns = call("GET", "/connections?role=buyers", him)[1]
check("seeded invite is My agent", him_conns[0]["kind"] == "MyAgent", him_conns[0]["kind"])

# Distribution API exposes the Open price
st, key = call("POST", "/account/api-key", sky)
req = urllib.request.Request(B + "/v1/distribution/inventory", headers={"X-Api-Key": key["apiKey"]})
feed = json.loads(urllib.request.urlopen(req).read())
dxb = next((x for x in feed["items"] if x["id"] == inv["id"]), None)
check("API feed uses Open price", dxb and dxb["price"] == 11500, dxb)

# Validation
st, err = call("POST", "/inventory", sky, {"category": "Event", "title": "bad", "origin": "", "startDate": None, "totalQuantity": 1, "netPrice": 0, "event": ONE(100),
    "visibility": "Private", "bookingMode": "Offline", "apiDistribution": False, "attributes": {}, "openMarkupType": "Fixed", "openMarkup": -500})
check("negative tier price rejected", st == 400, err)

print("\nALL PASSED" if not fails else "\nFAILURES: " + ", ".join(fails))
