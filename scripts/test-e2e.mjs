import { WebSocket as WS } from "ws";
const BASE = "http://127.0.0.1:8799";
const results = [];
let failed = 0;
const ok = (name, cond, extra = "") => {
  results.push(`${cond ? "PASS" : "FAIL"} ${name}${cond ? "" : " :: " + extra}`);
  if (!cond) failed++;
};
const jar = () => ({ cookie: "" });
async function req(j, path, method = "GET", body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", cookie: j.cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setc = res.headers.get("set-cookie");
  if (setc) j.cookie = setc.split(";")[0];
  let data = null;
  try { data = await res.json(); } catch {}
  return { res, data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function wsListen(params, cookie) {
  const events = [];
  const sock = new WS(BASE.replace("http", "ws") + "/ws?" + params, { headers: { cookie } });
  const opened = new Promise((res, rej) => {
    sock.on("open", () => res(true));
    sock.on("error", (e) => rej(e));
  });
  sock.on("message", (d) => { try { events.push(JSON.parse(d.toString())); } catch {} });
  return { events, opened, sock };
}
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(120); }
  return fn();
}

// ---- 1. all pages return 200
for (const p of ["/", "/order.html", "/cart.html", "/login.html", "/signup.html",
                 "/owner.html", "/owner-menu.html", "/orders.html", "/order-status.html",
                 "/sw.js", "/manifest.webmanifest", "/api/health"]) {
  const r = await fetch(BASE + p);
  ok("GET " + p, r.status === 200, String(r.status));
}
ok("404 for missing page", (await fetch(BASE + "/nope.html")).status === 404);

// ---- 2. customer signup + menu
const cust = jar();
let r = await req(cust, "/api/auth/signup", "POST",
  { name: "Test Customer", email: "cust@example.com", phone: "555-0100", password: "password123" });
ok("customer signup", r.res.status === 201, JSON.stringify(r.data));
r = await req(cust, "/api/auth/me");
ok("auth/me returns customer", r.data?.user?.email === "cust@example.com");
r = await req(cust, "/api/menu");
ok("menu grouped + seeded", r.data?.menu?.base?.length === 3 && r.data.menu.sweet.length === 16
   && r.data.menu.savory.length === 17 && r.data.menu.extra.length === 7, JSON.stringify({b:r.data?.menu?.base?.length,s:r.data?.menu?.sweet?.length,v:r.data?.menu?.savory?.length,e:r.data?.menu?.extra?.length}));
ok("products seeded (Greek catalog)", Array.isArray(r.data?.products) && r.data.products.length >= 90, String(r.data?.products?.length));
const prodPizza = r.data.products.find((p) => p.id === "ca-pizza-k");
ok("product prices from screenshots", prodPizza?.price_cents === 750 && r.data.products.find((p)=>p.id==="dr-fix")?.price_cents === 200);
ok("offer has strikethrough price", r.data.products.find((p)=>p.id==="of-1")?.original_price_cents === 790);
const menu = r.data.menu;
const baseIng = menu.base[0], t1 = menu.sweet[0], t2 = menu.sweet[1];
ok("customer cannot list all ingredients", (await req(cust, "/api/menu/all")).res.status === 403);
ok("customer cannot see all orders", (await req(cust, "/api/orders")).res.status === 403);

// ---- 3. owner login + live dashboard socket
const owner = jar();
r = await req(owner, "/api/auth/login", "POST",
  { email: "weallphotobooth@gmail.com", password: "pvtNWbxw4MDb" });
ok("owner login", r.res.status === 200 && r.data?.user?.role === "owner", JSON.stringify(r.data));
const ownerWs = wsListen("role=owner", owner.cookie);
ok("owner websocket connects", await ownerWs.opened.then(() => true).catch((e) => e.message));

// ---- 4. place a pickup/cash order — server-side pricing
const expectedUnit = baseIng.price_cents + t1.price_cents + t2.price_cents;
r = await req(cust, "/api/orders", "POST", {
  items: [{ crepeName: "Test crêpe", baseId: baseIng.id, ingredientIds: [t1.id, t2.id], quantity: 2 }],
  fulfillmentType: "pickup", customerName: "Test Customer", phone: "555-0100",
  notes: "extra crispy", paymentMethod: "online",   // online w/o Stripe => cash fallback
});
ok("order created", r.res.status === 201, JSON.stringify(r.data));
const order = r.data.order;
ok("server re-priced order", order.total_cents === expectedUnit * 2,
   `${order.total_cents} vs ${expectedUnit * 2}`);
ok("stripe fallback to cash", order.payment_method === "cash" && r.data.stripeFallback === true);
ok("owner ws got new_order", await waitFor(() =>
   ownerWs.events.some((e) => e.type === "new_order" && e.orderId === order.id)));

// ---- 5. customer status socket + owner advances status
const custWs = wsListen("role=customer&orderId=" + order.id, cust.cookie);
ok("customer websocket connects", await custWs.opened.then(() => true).catch((e) => e.message));
r = await req(owner, `/api/orders/${order.id}/status`, "PATCH", { status: "completed" });
ok("invalid transition rejected", r.res.status === 400);
r = await req(owner, `/api/orders/${order.id}/status`, "PATCH", { status: "preparing" });
ok("owner advances to preparing", r.res.status === 200 && r.data.order.status === "preparing");
ok("customer ws got status_change", await waitFor(() =>
   custWs.events.some((e) => e.type === "status_change" && e.status === "preparing")));
r = await req(cust, `/api/orders/${order.id}/cancel`, "POST");
ok("cancel blocked after received", r.res.status === 400);
await req(owner, `/api/orders/${order.id}/status`, "PATCH", { status: "ready" });
r = await req(owner, `/api/orders/${order.id}/status`, "PATCH", { status: "completed" });
ok("pickup flow ends at completed", r.data?.order?.status === "completed");

// ---- 6. delivery flow + customer cancel while received
r = await req(cust, "/api/orders", "POST", {
  items: [{ baseId: menu.base[1].id, ingredientIds: [menu.savory[0].id], quantity: 1 }],
  fulfillmentType: "delivery", address: "12 Rue des Crêpes", customerName: "Test Customer",
  phone: "555-0100", paymentMethod: "cash",
});
const order2 = r.data.order;
ok("delivery order created", r.res.status === 201 && order2.address === "12 Rue des Crêpes");
r = await req(cust, `/api/orders/${order2.id}/cancel`, "POST");
ok("customer cancels while received", r.res.status === 200 && r.data.order.status === "cancelled");
ok("owner ws saw cancellation", await waitFor(() =>
   ownerWs.events.some((e) => e.type === "status_change" && e.orderId === order2.id && e.status === "cancelled")));
r = await req(cust, "/api/orders", "POST", {
  items: [{ baseId: menu.base[1].id, ingredientIds: [], quantity: 1 }],
  fulfillmentType: "delivery", address: "12 Rue des Crêpes", customerName: "T", phone: "5",
  paymentMethod: "cash",
});
const order3 = r.data.order;
for (const st of ["preparing", "ready", "out_for_delivery", "completed"]) {
  r = await req(owner, `/api/orders/${order3.id}/status`, "PATCH", { status: st });
  if (r.res.status !== 200) break;
}
ok("delivery flow: received→…→completed", r.data?.order?.status === "completed", JSON.stringify(r.data));
r = await req(cust, "/api/orders", "POST", {
  items: [{ baseId: baseIng.id, ingredientIds: [], quantity: 1 }],
  fulfillmentType: "delivery", customerName: "T", phone: "5", paymentMethod: "cash",
});
ok("delivery without address rejected", r.res.status === 400);

// ---- 6b. product (catalog) order with server-side pricing
r = await req(cust, "/api/orders", "POST", {
  items: [
    { productId: "ca-pizza-k", quantity: 2 },       // 7.50 x2
    { productId: "so-coca", quantity: 1 },          // 1.50
    { baseId: menu.base[0].id, ingredientIds: [t1.id], quantity: 1 },
  ],
  fulfillmentType: "pickup", customerName: "T", phone: "5", paymentMethod: "cash",
});
const prodOrder = r.data?.order;
ok("catalog-product order created", r.res.status === 201, JSON.stringify(r.data));
ok("mixed order re-priced server-side",
   prodOrder?.total_cents === 750 * 2 + 150 + (menu.base[0].price_cents + t1.price_cents),
   String(prodOrder?.total_cents));
ok("product name snapshotted", prodOrder?.items.some((i) => i.crepe_name === "Pizza Κρέπα (Κανονική)"));
r = await req(cust, "/api/orders", "POST", {
  items: [{ productId: "does-not-exist", quantity: 1 }],
  fulfillmentType: "pickup", customerName: "T", phone: "5", paymentMethod: "cash",
});
ok("unknown product rejected", r.res.status === 400);

// ---- 6c. owner product management
r = await req(owner, "/api/menu/products", "POST",
  { name: "Test Κρέπα Praline", category: "sweet_crepe", subcategory: "Mini", price_cents: 420, recommended: true });
ok("owner adds product", r.res.status === 201, JSON.stringify(r.data));
const newProd = r.data.product;
r = await req(cust, "/api/menu");
ok("new product visible to customers", r.data.products.some((p) => p.id === newProd.id && p.recommended === 1));
r = await req(owner, `/api/menu/products/${newProd.id}`, "PATCH", { price_cents: 450, active: false });
ok("product patch works", r.data?.product?.price_cents === 450 && r.data.product.active === 0);
r = await req(cust, "/api/menu");
ok("hidden product gone for customers", !r.data.products.some((p) => p.id === newProd.id));
r = await req(cust, "/api/orders", "POST", {
  items: [{ productId: newProd.id, quantity: 1 }],
  fulfillmentType: "pickup", customerName: "T", phone: "5", paymentMethod: "cash",
});
ok("inactive product rejected in orders", r.res.status === 400);
r = await req(owner, `/api/menu/products/${newProd.id}`, "DELETE");
ok("owner deletes product", r.res.status === 200);
ok("customer cannot manage products",
   (await req(cust, "/api/menu/products", "POST", { name: "x", category: "dips", price_cents: 1 })).res.status === 403);

// ---- 7. order visibility
r = await req(cust, "/api/orders/mine");
ok("customer history has 4 orders", r.data?.orders?.length === 4, JSON.stringify(r.data?.orders?.length));
r = await req(owner, "/api/orders?status=history");
ok("owner history filter", r.res.status === 200 && r.data.orders.length >= 2);
r = await req(owner, "/api/orders?status=active&type=pickup");
ok("owner type filter works", r.res.status === 200);
const stranger = jar();
await req(stranger, "/api/auth/signup", "POST",
  { name: "Stranger", email: "stranger@example.com", password: "password123" });
r = await req(stranger, "/api/orders/" + order.id);
ok("stranger cannot read others' order", r.res.status === 404);

// ---- 8. menu management
r = await req(owner, "/api/menu/items", "POST", { name: "Goat Cheese", category: "savory", price_cents: 175 });
ok("owner adds ingredient", r.res.status === 201, JSON.stringify(r.data));
const newIng = r.data.ingredient;
r = await req(cust, "/api/menu");
ok("new ingredient live for customers", r.data.menu.savory.some((i) => i.id === newIng.id));
r = await req(owner, `/api/menu/items/${newIng.id}`, "PATCH", { price_cents: 225, name: "Aged Goat Cheese" });
ok("inline edit name+price", r.data?.ingredient?.price_cents === 225 && r.data.ingredient.name === "Aged Goat Cheese");
await req(owner, `/api/menu/items/${newIng.id}`, "PATCH", { active: false });
r = await req(cust, "/api/menu");
ok("deactivated ingredient hidden", !r.data.menu.savory.some((i) => i.id === newIng.id));
r = await req(cust, "/api/orders", "POST", {
  items: [{ baseId: baseIng.id, ingredientIds: [newIng.id], quantity: 1 }],
  fulfillmentType: "pickup", customerName: "T", phone: "5", paymentMethod: "cash",
});
ok("inactive ingredient rejected in orders", r.res.status === 400);
r = await req(owner, `/api/menu/items/${newIng.id}`, "DELETE");
ok("owner deletes ingredient", r.res.status === 200);
ok("customer cannot add menu items",
   (await req(cust, "/api/menu/items", "POST", { name: "X", category: "extra", price_cents: 1 })).res.status === 403);

// ---- 8b. εικόνες προϊόντων/υλικών
const PNG1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
r = await req(owner, "/api/menu/image/so-coca", "POST", { dataUrl: PNG1 });
ok("owner uploads product photo", r.res.status === 200, JSON.stringify(r.data));
r = await req(owner, "/api/menu/image/sw-banana", "POST", { dataUrl: PNG1 });
ok("owner uploads ingredient photo", r.res.status === 200);
let imgRes = await fetch(BASE + "/api/images/so-coca");
ok("image served with mime", imgRes.status === 200 && imgRes.headers.get("content-type") === "image/png");
r = await req(cust, "/api/menu");
ok("menu exposes image version", Boolean(r.data.products.find((p) => p.id === "so-coca")?.image_ver)
   && Boolean(r.data.menu.sweet.find((i) => i.id === "sw-banana")?.image_ver));
ok("customer cannot upload photos",
   (await req(cust, "/api/menu/image/so-coca", "POST", { dataUrl: PNG1 })).res.status === 403);
ok("bad payload rejected",
   (await req(owner, "/api/menu/image/so-coca", "POST", { dataUrl: "data:text/html;base64,PGI+" })).res.status === 400);
ok("photo for unknown entity rejected",
   (await req(owner, "/api/menu/image/nope-123", "POST", { dataUrl: PNG1 })).res.status === 404);
r = await req(owner, "/api/menu/image/so-coca", "DELETE");
ok("owner removes photo", r.res.status === 200);
imgRes = await fetch(BASE + "/api/images/so-coca");
ok("removed photo returns 404", imgRes.status === 404);

// ---- 9. push + misc
r = await req(cust, "/api/push/vapid-public-key");
ok("vapid public key served", typeof r.data?.key === "string" && r.data.key.startsWith("B"));
r = await req(cust, "/api/push/subscribe", "POST",
  { endpoint: "https://push.example/ep1", keys: { p256dh: "BAAA", auth: "xxxx" } });
ok("push subscribe stored", r.res.status === 200);
r = await req(cust, "/api/push/unsubscribe", "POST", { endpoint: "https://push.example/ep1" });
ok("push unsubscribe", r.res.status === 200);
r = await fetch(BASE + "/api/stripe/webhook", { method: "POST", body: "{}" });
ok("stripe webhook rejects unsigned", r.status === 400);
r = await req(jar(), "/api/auth/login", "POST", { email: "cust@example.com", password: "wrongpass" });
ok("wrong password rejected", r.res.status === 401);

ownerWs.sock.close(); custWs.sock.close();
console.log(results.join("\n"));
console.log(failed ? `\n${failed} FAILURES` : "\nALL TESTS PASSED");
process.exit(failed ? 1 : 0);
