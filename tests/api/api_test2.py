"""Open-stock booking requests: no handshake, seller contacts buyer, payment offline/online, ticket issued."""
import json, urllib.request, urllib.error

B = "http://localhost:5082/api"
fails = []

def call(method, path, token=None, body=None):
    headers = {"Content-Type": "application/json"}
    if token: headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as r: status, text = r.status, r.read()
    except urllib.error.HTTPError as e: status, text = e.code, e.read()
    try: return status, (json.loads(text) if text else None)
    except Exception: return status, text

def check(name, cond, info=""):
    print(("OK  " if cond else "FAIL"), name, "" if cond else info)
    if not cond: fails.append(name)

def login(email, pw="Demo@1234"):
    return call("POST", "/auth/login", body={"identifier": email, "password": pw})[1]["token"]

globe, coastal, skyline, buyer, admin, city = (login("globe@eventgaruda.com"), login("coastal@eventgaruda.com"), login("skyline@eventgaruda.com"),
                                               login("buyer@eventgaruda.com"), login("admin@eventgaruda.com", "Admin@1234"), login("cityshows@eventgaruda.com"))

# Globe has NO handshake with Coastal
_, items = call("GET", "/marketplace?category=Hotel", globe)
taj = next(i for i in items["items"] if "Taj" in i["title"])
check("open stock: price visible without handshake", taj["price"] == 14500 and taj["canRequest"] and taj["access"] == "none", taj)
_, q = call("POST", "/marketplace/quote", globe, {"inventoryId": taj["id"], "quantity": 2, "nights": 3})
check("quote without handshake (2 rooms x 3 nights, no markup)", q.get("total") == 14500 * 2 * 3, q)

st, bk = call("POST", "/bookings", globe, {"inventoryId": taj["id"], "quantity": 2, "nights": 3, "travelDate": taj["startDate"], "customerName": "Mr Shah"})
check("booking request created", st == 200 and bk["status"] == "Pending" and bk["paymentMethod"] == "Direct" and bk["paymentStatus"] == "Awaiting", (st, bk))
check("buyer sees seller contact", bk["counterparty"]["phone"] == "9811000002", bk.get("counterparty"))

_, n = call("GET", "/notifications", coastal)
check("seller notified with buyer contact", any(i["type"] == "booking.request" and "9811000006" in i["message"] for i in n["items"]))

_, sales = call("GET", "/bookings?scope=sales", coastal)
sb = next(s for s in sales if s["id"] == bk["id"])
check("seller sees buyer contact", sb["counterparty"]["email"] == "globe@eventgaruda.com", sb["counterparty"])

# Buyer reports offline payment, seller marks received, issues ticket
_, r = call("POST", f"/bookings/{bk['id']}/payment/report", globe, {"note": "NEFT UTR 5566"})
check("buyer reports payment", r["buyerPaymentNote"] == "NEFT UTR 5566")
_, r = call("POST", f"/bookings/{bk['id']}/payment/mark-paid", coastal, {"via": "Offline", "reference": "UTR5566"})
check("seller marks paid offline", r["paymentStatus"] == "Paid" and r["paidVia"] == "Offline")
_, r = call("POST", f"/bookings/{bk['id']}/confirm", coastal, {"supplierReference": "TAJ-CNF-221"})
check("ticket issued with invoice", r["status"] == "Confirmed" and r["invoiceNumber"])

# Second request: seller asks buyer to pay online on the platform
pkg = next(i for i in call("GET", "/marketplace?category=Cruise", globe)[1]["items"])
_, bk2 = call("POST", "/bookings", globe, {"inventoryId": pkg["id"], "quantity": 1})
_, r = call("POST", f"/bookings/{bk2['id']}/payment/request", coastal)
check("seller requests online payment", r["paymentStatus"] == "Requested")
_, dash = call("GET", "/dashboard", globe)
check("buyer dashboard shows payment due", dash["paymentsDue"] == 1, dash["paymentsDue"])
_, co = call("POST", "/payments/booking-checkout", globe, {"bookingId": bk2["id"]})
check("booking checkout amount", co["amountMinor"] == int(pkg["price"] * 100), co)
_, paid = call("POST", "/payments/verify", globe, {"paymentId": co["paymentId"], "orderId": co["orderId"], "gatewayPaymentId": "pay_sim_b", "signature": "simulated-success"})
_, b2 = call("GET", f"/bookings/{bk2['id']}", globe)
check("booking marked paid online", b2["paymentStatus"] == "Paid" and b2["paidVia"] == "Online", b2["paymentStatus"])
_, pays = call("GET", "/admin/payments?payout=Pending", admin)
check("admin payout due for booking", any(p["bookingReference"] == bk2["reference"] and p["payee"]["agencyName"] == "Coastal Beach Festivals" for p in pays), pays)

# Connected buyer: credit by default, but can choose to pay separately
dxb = next(i for i in call("GET", "/marketplace?category=Airline", buyer)[1]["items"] if "DXB" in i["title"])
_, c1 = call("POST", "/bookings", buyer, {"inventoryId": dxb["id"], "quantity": 1})
check("connected buyer: credit + instant (Online)", c1["paymentMethod"] == "Credit" and c1["status"] == "Confirmed", c1)
_, c2 = call("POST", "/bookings", buyer, {"inventoryId": dxb["id"], "quantity": 1, "payDirect": True})
check("connected buyer can request & pay separately (pending, markup kept)", c2["paymentMethod"] == "Direct" and c2["status"] == "Pending" and c2["unitPrice"] == dxb["price"], c2)

# Blocked buyer can't request; selected-agents stock not open to strangers
sky_buyers = call("GET", "/connections?role=buyers", skyline)[1]
conn = next(c for c in sky_buyers if c["buyer"]["agencyName"] == "Wanderlust Tickets")
call("POST", f"/connections/{conn['id']}/block", skyline)
st, err = call("POST", "/bookings", buyer, {"inventoryId": dxb["id"], "quantity": 1, "payDirect": True})
check("blocked buyer cannot request", st == 403, err)
_, it = call("GET", f"/marketplace/{dxb['id']}", buyer)
check("blocked buyer sees no price", it["price"] is None and not it["canRequest"] and it["access"] == "blocked", it)
call("POST", f"/connections/{conn['id']}/block?unblock=true", skyline)

_, gl = call("GET", "/marketplace?category=Activity", globe)
check("selected-agents stock hidden from strangers", gl["total"] == 0, gl["total"])

# Cancelling a paid-online request alerts admin about the refund
call("POST", f"/bookings/{bk2['id']}/cancel", coastal, {"note": "Sold out"})
_, an = call("GET", "/notifications", admin)
check("refund alert to admin", any(i["type"] == "refund.due" for i in an["items"]))

print("\nALL PASSED" if not fails else "\nFAILURES: " + ", ".join(fails))
