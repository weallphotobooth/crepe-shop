import { Hono } from "hono";
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { hashPassword, verifyPassword, signJwt, verifyJwt, randomId } from "./crypto";
import { OrderHub } from "./hub";
import { pushToUsers } from "./push";
import { sendStatusEmail } from "./email";
import { createCheckoutSession, stripeEnabled, verifyStripeSignature } from "./stripe";
import type {
  Env,
  SessionUser,
  UserRow,
  IngredientRow,
  OrderRow,
  OrderItemRow,
  OrderStatus,
  ProductRow,
} from "./types";

export { OrderHub };

type Vars = { user: SessionUser | null };
const app = new Hono<{ Bindings: Env; Variables: Vars }>();

const SESSION_COOKIE = "session";
const SESSION_TTL_S = 7 * 24 * 3600;

// ---------------------------------------------------------------------------
// Session middleware + guards
// ---------------------------------------------------------------------------

app.use("*", async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  let user: SessionUser | null = null;
  if (token) user = await verifyJwt<SessionUser>(token, c.env.SESSION_SECRET);
  c.set("user", user);
  await next();
});

function requireUser(c: Context<{ Bindings: Env; Variables: Vars }>): SessionUser | null {
  return c.get("user");
}

function requireOwner(c: Context<{ Bindings: Env; Variables: Vars }>): SessionUser | null {
  const user = c.get("user");
  return user?.role === "owner" ? user : null;
}

async function setSessionCookie(c: Context<{ Bindings: Env; Variables: Vars }>, user: UserRow) {
  const payload: SessionUser = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S,
  };
  const token = await signJwt(payload as unknown as Record<string, unknown>, c.env.SESSION_SECRET);
  // Secure is dropped on plain-http localhost so `wrangler dev` works everywhere.
  const secure = new URL(c.req.url).protocol === "https:";
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_S,
  });
}

// ---------------------------------------------------------------------------
// Realtime broadcast via the OrderHub Durable Object
// ---------------------------------------------------------------------------

async function broadcast(env: Env, event: Record<string, unknown>): Promise<void> {
  const stub = env.ORDER_HUB.get(env.ORDER_HUB.idFromName("global"));
  await stub.fetch("https://hub/broadcast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

app.post("/api/auth/signup", async (c) => {
  const body = await c.req.json<{ name?: string; email?: string; phone?: string; password?: string }>().catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON" }, 400);
  const name = (body.name ?? "").trim();
  const email = (body.email ?? "").trim().toLowerCase();
  const phone = (body.phone ?? "").trim();
  const password = body.password ?? "";
  if (!name || name.length > 100) return c.json({ error: "Συμπλήρωσε το όνομά σου." }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ error: "Συμπλήρωσε ένα έγκυρο email." }, 400);
  if (password.length < 8) return c.json({ error: "Ο κωδικός πρέπει να έχει τουλάχιστον 8 χαρακτήρες." }, 400);

  const existing = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (existing) return c.json({ error: "Υπάρχει ήδη λογαριασμός με αυτό το email." }, 409);

  const id = randomId();
  const passwordHash = await hashPassword(password);
  await c.env.DB.prepare(
    "INSERT INTO users (id, email, password_hash, name, phone, role) VALUES (?, ?, ?, ?, ?, 'customer')"
  )
    .bind(id, email, passwordHash, name, phone || null)
    .run();

  const user = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<UserRow>();
  await setSessionCookie(c, user!);
  return c.json({ user: publicUser(user!) }, 201);
});

app.post("/api/auth/login", async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>().catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON" }, 400);
  const email = (body.email ?? "").trim().toLowerCase();
  const user = await c.env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>();
  if (!user || !(await verifyPassword(body.password ?? "", user.password_hash))) {
    return c.json({ error: "Λάθος email ή κωδικός." }, 401);
  }
  await setSessionCookie(c, user);
  return c.json({ user: publicUser(user) });
});

app.post("/api/auth/logout", (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/auth/me", async (c) => {
  const session = c.get("user");
  if (!session) return c.json({ user: null });
  const user = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(session.sub).first<UserRow>();
  return c.json({ user: user ? publicUser(user) : null });
});

function publicUser(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    defaultAddress: u.default_address,
    role: u.role,
  };
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

const CATEGORIES = ["base", "sweet", "savory", "extra"] as const;

// Databases created before the photos feature lack the images table; create it
// on demand so menu queries never fail, even without re-running the migration.
let imagesTableEnsured = false;
async function ensureImagesTable(env: Env): Promise<void> {
  if (imagesTableEnsured) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS images (
       entity_id TEXT PRIMARY KEY,
       mime TEXT NOT NULL,
       data_b64 TEXT NOT NULL,
       updated_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`
  ).run();
  imagesTableEnsured = true;
}

app.get("/api/menu", async (c) => {
  await ensureImagesTable(c.env);
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, category, price_cents, (SELECT updated_at FROM images WHERE entity_id = ingredients.id) AS image_ver FROM ingredients WHERE active = 1 ORDER BY sort_order, name"
  ).all<IngredientRow>();
  const grouped: Record<string, IngredientRow[]> = { base: [], sweet: [], savory: [], extra: [] };
  for (const row of results ?? []) (grouped[row.category] ?? (grouped[row.category] = [])).push(row);
  const { results: products } = await c.env.DB.prepare(
    "SELECT id, name, category, subcategory, description, price_cents, original_price_cents, recommended, sort_order, (SELECT updated_at FROM images WHERE entity_id = products.id) AS image_ver FROM products WHERE active = 1 ORDER BY category, sort_order, name"
  ).all<ProductRow>();
  return c.json({ menu: grouped, products: products ?? [] });
});

app.get("/api/menu/all", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  await ensureImagesTable(c.env);
  const { results } = await c.env.DB.prepare(
    "SELECT *, (SELECT updated_at FROM images WHERE entity_id = ingredients.id) AS image_ver FROM ingredients ORDER BY category, sort_order, name"
  ).all<IngredientRow>();
  const { results: products } = await c.env.DB.prepare(
    "SELECT *, (SELECT updated_at FROM images WHERE entity_id = products.id) AS image_ver FROM products ORDER BY category, sort_order, name"
  ).all<ProductRow>();
  return c.json({ ingredients: results ?? [], products: products ?? [] });
});

app.post("/api/menu/items", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const body = await c.req.json<{ name?: string; category?: string; price_cents?: number }>().catch(() => null);
  const name = (body?.name ?? "").trim();
  const category = body?.category ?? "";
  const priceCents = Math.round(Number(body?.price_cents));
  if (!name || name.length > 60) return c.json({ error: "Απαιτείται όνομα (έως 60 χαρακτήρες)." }, 400);
  if (!CATEGORIES.includes(category as (typeof CATEGORIES)[number]))
    return c.json({ error: "Μη έγκυρη κατηγορία." }, 400);
  if (!Number.isFinite(priceCents) || priceCents < 0 || priceCents > 100000)
    return c.json({ error: "Μη έγκυρη τιμή." }, 400);

  const id = randomId();
  const maxSort = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), 0) AS m FROM ingredients WHERE category = ?"
  )
    .bind(category)
    .first<{ m: number }>();
  await c.env.DB.prepare(
    "INSERT INTO ingredients (id, name, category, price_cents, active, sort_order) VALUES (?, ?, ?, ?, 1, ?)"
  )
    .bind(id, name, category, priceCents, (maxSort?.m ?? 0) + 1)
    .run();
  const row = await c.env.DB.prepare("SELECT * FROM ingredients WHERE id = ?").bind(id).first<IngredientRow>();
  return c.json({ ingredient: row }, 201);
});

app.patch("/api/menu/items/:id", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT * FROM ingredients WHERE id = ?").bind(id).first<IngredientRow>();
  if (!existing) return c.json({ error: "Δεν βρέθηκε" }, 404);
  const body = await c.req
    .json<{ name?: string; category?: string; price_cents?: number; active?: boolean | number; sort_order?: number }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON" }, 400);

  const updates: string[] = [];
  const values: unknown[] = [];
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name || name.length > 60) return c.json({ error: "Μη έγκυρο όνομα." }, 400);
    updates.push("name = ?");
    values.push(name);
  }
  if (body.category !== undefined) {
    if (!CATEGORIES.includes(body.category as (typeof CATEGORIES)[number]))
      return c.json({ error: "Μη έγκυρη κατηγορία." }, 400);
    updates.push("category = ?");
    values.push(body.category);
  }
  if (body.price_cents !== undefined) {
    const price = Math.round(Number(body.price_cents));
    if (!Number.isFinite(price) || price < 0 || price > 100000) return c.json({ error: "Μη έγκυρη τιμή." }, 400);
    updates.push("price_cents = ?");
    values.push(price);
  }
  if (body.active !== undefined) {
    updates.push("active = ?");
    values.push(body.active ? 1 : 0);
  }
  if (body.sort_order !== undefined) {
    updates.push("sort_order = ?");
    values.push(Math.round(Number(body.sort_order)) || 0);
  }
  if (updates.length === 0) return c.json({ error: "Δεν υπάρχει κάτι για ενημέρωση." }, 400);

  await c.env.DB.prepare(`UPDATE ingredients SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...values, id)
    .run();
  const row = await c.env.DB.prepare("SELECT * FROM ingredients WHERE id = ?").bind(id).first<IngredientRow>();
  return c.json({ ingredient: row });
});

app.delete("/api/menu/items/:id", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM ingredients WHERE id = ?").bind(id).run();
  if (!res.meta.changes) return c.json({ error: "Δεν βρέθηκε" }, 404);
  return c.json({ ok: true });
});

const PRODUCT_CATEGORIES = [
  "offers", "sandwich", "savory_crepe", "sweet_crepe", "byo",
  "dips", "fries", "burgers", "juices", "soft", "drinks",
] as const;

app.post("/api/menu/products", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const body = await c.req
    .json<{ name?: string; category?: string; subcategory?: string; description?: string;
            price_cents?: number; original_price_cents?: number | null; recommended?: boolean | number }>()
    .catch(() => null);
  const name = (body?.name ?? "").trim();
  const category = body?.category ?? "";
  const priceCents = Math.round(Number(body?.price_cents));
  if (!name || name.length > 160) return c.json({ error: "Απαιτείται όνομα (έως 160 χαρακτήρες)." }, 400);
  if (!PRODUCT_CATEGORIES.includes(category as (typeof PRODUCT_CATEGORIES)[number]))
    return c.json({ error: "Μη έγκυρη κατηγορία." }, 400);
  if (!Number.isFinite(priceCents) || priceCents < 0 || priceCents > 100000)
    return c.json({ error: "Μη έγκυρη τιμή." }, 400);
  const id = randomId();
  const maxSort = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), 0) AS m FROM products WHERE category = ?"
  ).bind(category).first<{ m: number }>();
  await c.env.DB.prepare(
    `INSERT INTO products (id, name, category, subcategory, description, price_cents, original_price_cents, active, recommended, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).bind(
    id, name, category,
    (body?.subcategory ?? "").trim() || null,
    (body?.description ?? "").trim() || null,
    priceCents,
    Number.isFinite(Number(body?.original_price_cents)) && body?.original_price_cents ? Math.round(Number(body.original_price_cents)) : null,
    body?.recommended ? 1 : 0,
    (maxSort?.m ?? 0) + 1
  ).run();
  const row = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first<ProductRow>();
  return c.json({ product: row }, 201);
});

app.patch("/api/menu/products/:id", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first<ProductRow>();
  if (!existing) return c.json({ error: "Δεν βρέθηκε" }, 404);
  const body = await c.req
    .json<{ name?: string; category?: string; subcategory?: string | null; description?: string | null;
            price_cents?: number; original_price_cents?: number | null;
            active?: boolean | number; recommended?: boolean | number; sort_order?: number }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Μη έγκυρο αίτημα" }, 400);
  const updates: string[] = [];
  const values: unknown[] = [];
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name || name.length > 160) return c.json({ error: "Μη έγκυρο όνομα." }, 400);
    updates.push("name = ?"); values.push(name);
  }
  if (body.category !== undefined) {
    if (!PRODUCT_CATEGORIES.includes(body.category as (typeof PRODUCT_CATEGORIES)[number]))
      return c.json({ error: "Μη έγκυρη κατηγορία." }, 400);
    updates.push("category = ?"); values.push(body.category);
  }
  if (body.subcategory !== undefined) {
    updates.push("subcategory = ?"); values.push(String(body.subcategory ?? "").trim() || null);
  }
  if (body.description !== undefined) {
    updates.push("description = ?"); values.push(String(body.description ?? "").trim() || null);
  }
  if (body.price_cents !== undefined) {
    const price = Math.round(Number(body.price_cents));
    if (!Number.isFinite(price) || price < 0 || price > 100000) return c.json({ error: "Μη έγκυρη τιμή." }, 400);
    updates.push("price_cents = ?"); values.push(price);
  }
  if (body.original_price_cents !== undefined) {
    const p = body.original_price_cents === null ? null : Math.round(Number(body.original_price_cents));
    updates.push("original_price_cents = ?"); values.push(p);
  }
  if (body.active !== undefined) { updates.push("active = ?"); values.push(body.active ? 1 : 0); }
  if (body.recommended !== undefined) { updates.push("recommended = ?"); values.push(body.recommended ? 1 : 0); }
  if (body.sort_order !== undefined) { updates.push("sort_order = ?"); values.push(Math.round(Number(body.sort_order)) || 0); }
  if (updates.length === 0) return c.json({ error: "Δεν υπάρχει κάτι για ενημέρωση." }, 400);
  await c.env.DB.prepare(`UPDATE products SET ${updates.join(", ")} WHERE id = ?`).bind(...values, id).run();
  const row = await c.env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first<ProductRow>();
  return c.json({ product: row });
});

app.delete("/api/menu/products/:id", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const res = await c.env.DB.prepare("DELETE FROM products WHERE id = ?").bind(c.req.param("id")).run();
  if (!res.meta.changes) return c.json({ error: "Δεν βρέθηκε" }, 404);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Εικόνες προϊόντων / υλικών
// ---------------------------------------------------------------------------

app.post("/api/menu/image/:entityId", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const entityId = c.req.param("entityId");
  const exists =
    (await c.env.DB.prepare("SELECT id FROM products WHERE id = ?").bind(entityId).first()) ||
    (await c.env.DB.prepare("SELECT id FROM ingredients WHERE id = ?").bind(entityId).first());
  if (!exists) return c.json({ error: "Δεν βρέθηκε προϊόν ή υλικό." }, 404);
  await ensureImagesTable(c.env);
  const body = await c.req.json<{ dataUrl?: string }>().catch(() => null);
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(body?.dataUrl ?? "");
  if (!match) return c.json({ error: "Μη έγκυρη εικόνα (δεκτά: JPEG, PNG, WebP)." }, 400);
  if (match[2].length > 800_000)
    return c.json({ error: "Η εικόνα είναι πολύ μεγάλη — δοκίμασε μικρότερη." }, 400);
  await c.env.DB.prepare(
    `INSERT INTO images (entity_id, mime, data_b64, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(entity_id) DO UPDATE SET mime = excluded.mime, data_b64 = excluded.data_b64, updated_at = datetime('now')`
  ).bind(entityId, match[1], match[2]).run();
  return c.json({ ok: true });
});

app.delete("/api/menu/image/:entityId", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  await ensureImagesTable(c.env);
  await c.env.DB.prepare("DELETE FROM images WHERE entity_id = ?").bind(c.req.param("entityId")).run();
  return c.json({ ok: true });
});

app.get("/api/images/:entityId", async (c) => {
  await ensureImagesTable(c.env);
  const row = await c.env.DB.prepare("SELECT mime, data_b64 FROM images WHERE entity_id = ?")
    .bind(c.req.param("entityId"))
    .first<{ mime: string; data_b64: string }>();
  if (!row) return c.json({ error: "Δεν βρέθηκε" }, 404);
  const binStr = atob(row.data_b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      "Content-Type": row.mime,
      "Cache-Control": "public, max-age=31536000, immutable", // busted via ?v=
    },
  });
});

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

interface OrderItemInput {
  productId?: string;
  crepeName?: string;
  baseId?: string;
  ingredientIds?: string[];
  quantity?: number;
}

app.post("/api/orders", async (c) => {
  const session = requireUser(c);
  if (!session) return c.json({ error: "Συνδέσου για να κάνεις παραγγελία." }, 401);
  const body = await c.req
    .json<{
      items?: OrderItemInput[];
      fulfillmentType?: string;
      address?: string;
      customerName?: string;
      phone?: string;
      notes?: string;
      paymentMethod?: string;
    }>()
    .catch(() => null);
  if (!body) return c.json({ error: "Invalid JSON" }, 400);

  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0 || items.length > 20) return c.json({ error: "Το καλάθι σου είναι άδειο." }, 400);
  const fulfillmentType = body.fulfillmentType;
  if (fulfillmentType !== "delivery" && fulfillmentType !== "pickup")
    return c.json({ error: "Διάλεξε παραλαβή ή διανομή." }, 400);
  const customerName = (body.customerName ?? "").trim();
  const phone = (body.phone ?? "").trim();
  const address = (body.address ?? "").trim();
  if (!customerName) return c.json({ error: "Το όνομα είναι υποχρεωτικό." }, 400);
  if (!phone) return c.json({ error: "Το τηλέφωνο είναι υποχρεωτικό." }, 400);
  if (fulfillmentType === "delivery" && !address)
    return c.json({ error: "Για διανομή χρειάζεται διεύθυνση." }, 400);
  const requestedPayment = body.paymentMethod === "online" ? "online" : "cash";

  // ---- Server-side re-pricing: never trust client prices. -----------------
  const ingIds = new Set<string>();
  const prodIds = new Set<string>();
  for (const item of items) {
    if (item.productId) {
      prodIds.add(String(item.productId));
    } else if (item.baseId) {
      ingIds.add(item.baseId);
      for (const ingId of item.ingredientIds ?? []) ingIds.add(String(ingId));
    } else {
      return c.json({ error: "Μη έγκυρο προϊόν στο καλάθι." }, 400);
    }
    const qty = Math.round(Number(item.quantity ?? 1));
    if (!Number.isFinite(qty) || qty < 1 || qty > 20) return c.json({ error: "Μη έγκυρη ποσότητα." }, 400);
  }
  const byId = new Map<string, IngredientRow>();
  if (ingIds.size > 0) {
    const idList = [...ingIds];
    const placeholders = idList.map(() => "?").join(",");
    const { results: rows } = await c.env.DB.prepare(
      `SELECT id, name, category, price_cents FROM ingredients WHERE active = 1 AND id IN (${placeholders})`
    ).bind(...idList).all<IngredientRow>();
    for (const r of rows ?? []) byId.set(r.id, r);
  }
  const prodById = new Map<string, ProductRow>();
  if (prodIds.size > 0) {
    const idList = [...prodIds];
    const placeholders = idList.map(() => "?").join(",");
    const { results: rows } = await c.env.DB.prepare(
      `SELECT * FROM products WHERE active = 1 AND id IN (${placeholders})`
    ).bind(...idList).all<ProductRow>();
    for (const r of rows ?? []) prodById.set(r.id, r);
  }

  const orderId = randomId();
  let subtotalCents = 0;
  const preparedItems: {
    id: string;
    crepeName: string;
    baseId: string | null;
    snapshot: { id: string; name: string; price_cents: number }[];
    quantity: number;
    unitPriceCents: number;
  }[] = [];

  for (const item of items) {
    const quantity = Math.round(Number(item.quantity ?? 1));
    if (item.productId) {
      const prod = prodById.get(String(item.productId));
      if (!prod) return c.json({ error: "Κάποιο προϊόν δεν είναι πλέον διαθέσιμο." }, 400);
      subtotalCents += prod.price_cents * quantity;
      preparedItems.push({
        id: randomId(),
        crepeName: prod.name,
        baseId: null,
        snapshot: [{ id: prod.id, name: prod.name, price_cents: prod.price_cents }],
        quantity,
        unitPriceCents: prod.price_cents,
      });
      continue;
    }
    const base = byId.get(item.baseId!);
    if (!base || base.category !== "base")
      return c.json({ error: "Κάποια βάση δεν είναι πλέον διαθέσιμη." }, 400);
    const snapshot = [{ id: base.id, name: base.name, price_cents: base.price_cents }];
    let unit = base.price_cents;
    for (const ingId of item.ingredientIds ?? []) {
      if (ingId === item.baseId) continue;
      const ing = byId.get(String(ingId));
      if (!ing || ing.category === "base")
        return c.json({ error: "Κάποιο υλικό δεν είναι πλέον διαθέσιμο." }, 400);
      snapshot.push({ id: ing.id, name: ing.name, price_cents: ing.price_cents });
      unit += ing.price_cents;
    }
    const crepeName =
      (item.crepeName ?? "").trim().slice(0, 80) ||
      base.name + (snapshot.length > 1 ? ` + ${snapshot.length - 1} υλικά` : "");
    subtotalCents += unit * quantity;
    preparedItems.push({ id: randomId(), crepeName, baseId: base.id, snapshot, quantity, unitPriceCents: unit });
  }
  const totalCents = subtotalCents;

  // Online payment gracefully falls back to pay-on-arrival if Stripe isn't configured.
  const paymentMethod: "online" | "cash" =
    requestedPayment === "online" && stripeEnabled(c.env) ? "online" : "cash";
  const stripeFallback = requestedPayment === "online" && paymentMethod === "cash";

  const statements = [
    c.env.DB.prepare(
      `INSERT INTO orders (id, user_id, status, fulfillment_type, customer_name, phone, address,
         payment_method, payment_status, notes, subtotal_cents, total_cents)
       VALUES (?, ?, 'received', ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
    ).bind(
      orderId,
      session.sub,
      fulfillmentType,
      customerName,
      phone,
      fulfillmentType === "delivery" ? address : null,
      paymentMethod,
      (body.notes ?? "").trim().slice(0, 500) || null,
      subtotalCents,
      totalCents
    ),
    ...preparedItems.map((it) =>
      c.env.DB.prepare(
        `INSERT INTO order_items (id, order_id, crepe_name, base_id, ingredients_json, quantity, unit_price_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(it.id, orderId, it.crepeName, it.baseId, JSON.stringify(it.snapshot), it.quantity, it.unitPriceCents)
    ),
    c.env.DB.prepare(
      "INSERT INTO order_status_history (id, order_id, status) VALUES (?, ?, 'received')"
    ).bind(randomId(), orderId),
  ];
  await c.env.DB.batch(statements);

  // Stripe Checkout, if paying online.
  let checkoutUrl: string | null = null;
  if (paymentMethod === "online") {
    const sessionRes = await createCheckoutSession(
      c.env,
      orderId,
      session.email,
      preparedItems.map((it) => ({ name: it.crepeName, amountCents: it.unitPriceCents, quantity: it.quantity }))
    );
    if (sessionRes) {
      await c.env.DB.prepare("UPDATE orders SET stripe_session_id = ? WHERE id = ?")
        .bind(sessionRes.id, orderId)
        .run();
      checkoutUrl = sessionRes.url;
    } else {
      // Session creation failed — fall back rather than breaking checkout.
      await c.env.DB.prepare("UPDATE orders SET payment_method = 'cash' WHERE id = ?").bind(orderId).run();
    }
  }

  const order = await getOrderWithItems(c.env, orderId);

  // Realtime + owner notifications (don't block the response on push).
  await broadcast(c.env, { type: "new_order", orderId, order });
  c.executionCtx.waitUntil(notifyOwners(c.env, order!));

  return c.json({ order, checkoutUrl, stripeFallback }, 201);
});

async function notifyOwners(env: Env, order: NonNullable<Awaited<ReturnType<typeof getOrderWithItems>>>) {
  const { results } = await env.DB.prepare("SELECT id FROM users WHERE role = 'owner'").all<{ id: string }>();
  await pushToUsers(
    env,
    (results ?? []).map((r) => r.id),
    {
      title: "🥞 Νέα παραγγελία!",
      body: `${order.customer_name} — ${order.fulfillment_type === "delivery" ? "διανομή" : "παραλαβή"} — ${(order.total_cents / 100).toFixed(2)} €`,
      url: `${env.PUBLIC_BASE_URL}/owner.html`,
    }
  );
}

app.get("/api/orders/mine", async (c) => {
  const session = requireUser(c);
  if (!session) return c.json({ error: "Απαιτείται σύνδεση." }, 401);
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100"
  )
    .bind(session.sub)
    .all<OrderRow>();
  const orders = await attachItems(c.env, results ?? []);
  return c.json({ orders });
});

app.get("/api/orders", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const status = c.req.query("status");
  const type = c.req.query("type");
  const where: string[] = [];
  const binds: unknown[] = [];
  if (status === "active") {
    where.push("status IN ('received','preparing','ready','out_for_delivery')");
  } else if (status === "history") {
    where.push("status IN ('completed','cancelled')");
  } else if (status) {
    where.push("status = ?");
    binds.push(status);
  }
  if (type === "pickup" || type === "delivery") {
    where.push("fulfillment_type = ?");
    binds.push(type);
  }
  const sql = `SELECT * FROM orders ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT 200`;
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all<OrderRow>();
  const orders = await attachItems(c.env, results ?? []);
  return c.json({ orders });
});

app.get("/api/orders/:id", async (c) => {
  const session = requireUser(c);
  if (!session) return c.json({ error: "Απαιτείται σύνδεση." }, 401);
  const order = await getOrderWithItems(c.env, c.req.param("id"));
  if (!order) return c.json({ error: "Η παραγγελία δεν βρέθηκε." }, 404);
  if (session.role !== "owner" && order.user_id !== session.sub)
    return c.json({ error: "Η παραγγελία δεν βρέθηκε." }, 404);
  return c.json({ order });
});

const NEXT_STATUS: Record<string, (fulfillment: string) => OrderStatus[]> = {
  received: () => ["preparing", "cancelled"],
  preparing: () => ["ready", "cancelled"],
  ready: (f) => (f === "delivery" ? ["out_for_delivery"] : ["completed"]),
  out_for_delivery: () => ["completed"],
  completed: () => [],
  cancelled: () => [],
};

app.patch("/api/orders/:id/status", async (c) => {
  if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  const id = c.req.param("id");
  const body = await c.req.json<{ status?: string }>().catch(() => null);
  const nextStatus = body?.status as OrderStatus | undefined;
  const order = await c.env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first<OrderRow>();
  if (!order) return c.json({ error: "Η παραγγελία δεν βρέθηκε." }, 404);
  const allowed = NEXT_STATUS[order.status]?.(order.fulfillment_type) ?? [];
  if (!nextStatus || !allowed.includes(nextStatus))
    return c.json({ error: `Cannot move from '${order.status}' to '${nextStatus}'.` }, 400);

  await applyStatusChange(c.env, order, nextStatus, c.executionCtx);
  const updated = await getOrderWithItems(c.env, id);
  return c.json({ order: updated });
});

app.post("/api/orders/:id/cancel", async (c) => {
  const session = requireUser(c);
  if (!session) return c.json({ error: "Απαιτείται σύνδεση." }, 401);
  const id = c.req.param("id");
  const order = await c.env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first<OrderRow>();
  if (!order || order.user_id !== session.sub) return c.json({ error: "Η παραγγελία δεν βρέθηκε." }, 404);
  if (order.status !== "received")
    return c.json({ error: "Η παραγγελία ετοιμάζεται ήδη και δεν μπορεί πλέον να ακυρωθεί." }, 400);

  await applyStatusChange(c.env, order, "cancelled", c.executionCtx);
  const updated = await getOrderWithItems(c.env, id);
  return c.json({ order: updated });
});

async function applyStatusChange(
  env: Env,
  order: OrderRow,
  nextStatus: OrderStatus,
  ctx: { waitUntil(promise: Promise<unknown>): void }
): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(
      nextStatus,
      order.id
    ),
    env.DB.prepare("INSERT INTO order_status_history (id, order_id, status) VALUES (?, ?, ?)").bind(
      randomId(),
      order.id,
      nextStatus
    ),
  ]);
  await broadcast(env, {
    type: "status_change",
    orderId: order.id,
    status: nextStatus,
    fulfillmentType: order.fulfillment_type,
  });
  ctx.waitUntil(notifyCustomer(env, order, nextStatus));
}

const STATUS_LABELS: Record<string, string> = {
  preparing: "Η παραγγελία σου ετοιμάζεται!",
  ready: "Η παραγγελία σου είναι έτοιμη!",
  out_for_delivery: "Η παραγγελία σου είναι καθ' οδόν!",
  completed: "Ολοκληρώθηκε — καλή όρεξη!",
  cancelled: "Η παραγγελία σου ακυρώθηκε.",
};

async function notifyCustomer(env: Env, order: OrderRow, status: OrderStatus): Promise<void> {
  const label = STATUS_LABELS[status];
  if (!label) return;
  await pushToUsers(env, [order.user_id], {
    title: "Ο Μάγος",
    body: label,
    url: `${env.PUBLIC_BASE_URL}/order-status.html?id=${order.id}`,
  });
  const user = await env.DB.prepare("SELECT email, name FROM users WHERE id = ?")
    .bind(order.user_id)
    .first<{ email: string; name: string }>();
  if (user) await sendStatusEmail(env, user.email, user.name, order.id, status);
}

async function getOrderWithItems(env: Env, id: string) {
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first<OrderRow>();
  if (!order) return null;
  const { results } = await env.DB.prepare("SELECT * FROM order_items WHERE order_id = ?")
    .bind(id)
    .all<OrderItemRow>();
  return { ...order, items: (results ?? []).map(parseItem) };
}

async function attachItems(env: Env, orders: OrderRow[]) {
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const placeholders = ids.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT * FROM order_items WHERE order_id IN (${placeholders})`
  )
    .bind(...ids)
    .all<OrderItemRow>();
  const byOrder = new Map<string, ReturnType<typeof parseItem>[]>();
  for (const item of results ?? []) {
    if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
    byOrder.get(item.order_id)!.push(parseItem(item));
  }
  return orders.map((o) => ({ ...o, items: byOrder.get(o.id) ?? [] }));
}

function parseItem(item: OrderItemRow) {
  let ingredients: { id: string; name: string; price_cents: number }[] = [];
  try {
    ingredients = JSON.parse(item.ingredients_json);
  } catch {
    /* corrupt snapshot — show empty */
  }
  return {
    id: item.id,
    crepe_name: item.crepe_name,
    base_id: item.base_id,
    quantity: item.quantity,
    unit_price_cents: item.unit_price_cents,
    ingredients,
  };
}

// ---------------------------------------------------------------------------
// Web Push subscription management
// ---------------------------------------------------------------------------

app.get("/api/push/vapid-public-key", (c) => c.json({ key: c.env.VAPID_PUBLIC_KEY }));

app.post("/api/push/subscribe", async (c) => {
  const session = requireUser(c);
  if (!session) return c.json({ error: "Απαιτείται σύνδεση." }, 401);
  const body = await c.req
    .json<{ endpoint?: string; keys?: { p256dh?: string; auth?: string } }>()
    .catch(() => null);
  if (!body?.endpoint || !body.keys?.p256dh || !body.keys?.auth)
    return c.json({ error: "Μη έγκυρη εγγραφή ειδοποιήσεων." }, 400);
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`
  )
    .bind(randomId(), session.sub, body.endpoint, body.keys.p256dh, body.keys.auth)
    .run();
  return c.json({ ok: true });
});

app.post("/api/push/unsubscribe", async (c) => {
  const session = requireUser(c);
  if (!session) return c.json({ error: "Απαιτείται σύνδεση." }, 401);
  const body = await c.req.json<{ endpoint?: string }>().catch(() => null);
  if (!body?.endpoint) return c.json({ error: "Μη έγκυρο αίτημα." }, 400);
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
    .bind(body.endpoint, session.sub)
    .run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Stripe webhook
// ---------------------------------------------------------------------------

app.post("/api/stripe/webhook", async (c) => {
  const rawBody = await c.req.text();
  const valid = await verifyStripeSignature(c.env, rawBody, c.req.header("Stripe-Signature") ?? null);
  if (!valid) return c.json({ error: "Invalid signature" }, 400);

  let event: { type?: string; data?: { object?: { id?: string; metadata?: Record<string, string>; client_reference_id?: string } } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }

  if (event.type === "checkout.session.completed") {
    const obj = event.data?.object;
    const orderId = obj?.metadata?.order_id || obj?.client_reference_id;
    if (orderId) {
      await c.env.DB.prepare(
        "UPDATE orders SET payment_status = 'paid', updated_at = datetime('now') WHERE id = ?"
      )
        .bind(orderId)
        .run();
      await broadcast(c.env, { type: "payment_update", orderId, paymentStatus: "paid" });
    }
  }
  return c.json({ received: true });
});

// ---------------------------------------------------------------------------
// WebSocket upgrade → forward straight to the Durable Object
// ---------------------------------------------------------------------------

app.get("/ws", (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    return c.json({ error: "Expected WebSocket upgrade" }, 426);
  const role = c.req.query("role");
  if (role === "owner") {
    // Only authenticated owners get the firehose.
    if (!requireOwner(c)) return c.json({ error: "Μόνο για τον ιδιοκτήτη" }, 403);
  } else if (role === "customer") {
    if (!requireUser(c)) return c.json({ error: "Απαιτείται σύνδεση." }, 401);
  } else {
    return c.json({ error: "Invalid role" }, 400);
  }
  const stub = c.env.ORDER_HUB.get(c.env.ORDER_HUB.idFromName("global"));
  return stub.fetch(c.req.raw);
});

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

app.get("/api/health", (c) => c.json({ ok: true, time: new Date().toISOString() }));

// Anything else that reaches the Worker falls through to static assets.
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
