# Ο Μάγος (Κρεπερί) — Setup & Deploy Guide

A Greek online ordering system for the "Ο Μάγος" crêperie, running entirely on Cloudflare
(one Worker + D1 database + a Durable Object for realtime). No paid
third-party accounts are required — email (Resend) and online card payment
(Stripe) are optional add-ons that switch themselves off safely when their
API keys aren't configured.

## Owner login (seeded)

| | |
|---|---|
| **Email** | `weallphotobooth@gmail.com` |
| **Password** | `pvtNWbxw4MDb` |
| Dashboard | `/owner.html` · Menu manager: `/owner-menu.html` |

Change the password by generating a new hash and updating the database:

```bash
node scripts/hash-password.mjs "my-new-password"
npx wrangler d1 execute crepe-shop-db --local \
  --command "UPDATE users SET password_hash='<printed hash>' WHERE role='owner'"
# use --remote instead of --local for the deployed database
```

## 1. Test locally first (no Cloudflare account needed)

See **TEST-LOCALLY.md**, or just double-click `start-windows.bat`
(Windows) / `start-mac.command` (macOS). Everything — database included —
runs on your machine.

## 2. Deploy to Cloudflare

Prerequisites: a free Cloudflare account and Node.js 20+.

```bash
npm install
npx wrangler login                      # opens the browser once

# a) create the real database and wire it up
npx wrangler d1 create crepe-shop-db
#    -> copy the printed database_id into wrangler.toml ([[d1_databases]])

# b) run the migration against the real database
npm run migrate:remote

# c) move the two dev-convenience values to proper secrets
npx wrangler secret put SESSION_SECRET       # paste any long random string
npx wrangler secret put VAPID_PRIVATE_KEY    # paste the value currently in wrangler.toml
#    ...then delete both lines from [vars] in wrangler.toml.
#    (Rotating SESSION_SECRET just logs everyone out; rotating VAPID keys
#     breaks existing push subscriptions, so keep the generated pair.)

# d) ship it
npx wrangler deploy
```

The deploy prints your public URL, e.g. `https://crepe-shop.<you>.workers.dev`.
**Set `PUBLIC_BASE_URL` in wrangler.toml to that URL and run
`npx wrangler deploy` once more** — it's used in push-notification and email
links and in Stripe redirect URLs.

The `OrderHub` Durable Object provisions itself on first deploy via the
`[[migrations]]` block — nothing to do.

> A KV namespace was part of the original spec but ended up unused, so this
> build omits it. To add one later: `npx wrangler kv namespace create crepe-shop-kv`
> and add the `[[kv_namespaces]]` binding to wrangler.toml.

## 3. Optional: email receipts/updates via Resend

1. Create a free API key at resend.com.
2. `npx wrangler secret put RESEND_API_KEY`
3. Optionally set `EMAIL_FROM = "La Crêperie <orders@yourdomain.com>"` in
   `[vars]` (requires verifying the domain in Resend; otherwise the Resend
   sandbox sender is used).

Without the key, the app logs "skipping email" and carries on.

## 4. Optional: online card payment via Stripe

1. `npx wrangler secret put STRIPE_SECRET_KEY` (an `sk_live_…`/`sk_test_…` key)
2. In the Stripe dashboard add a webhook endpoint:
   `https://<your-url>/api/stripe/webhook`, subscribed to
   `checkout.session.completed`.
3. `npx wrangler secret put STRIPE_WEBHOOK_SECRET` (the `whsec_…` value).

Without these, customers can still choose "Pay online" — the order is
placed as pay-on-arrival and they're told so. Nothing breaks.

## Project layout

```
src/            Worker code (Hono routes, auth, Durable Object hub,
                Web Push, Resend + Stripe REST clients)
public/         The whole frontend (plain HTML/CSS/JS, no build step)
migrations/     Schema + seed data (idempotent, safe to re-run)
scripts/        hash-password.mjs · generate-vapid.mjs · test-e2e.mjs
```

## Automated test suite

With `wrangler dev` running in another terminal:

```bash
node scripts/test-e2e.mjs
```

66 checks: every page, auth, server-side re-pricing, realtime websockets
(owner + customer), status transitions, cancellation rules, menu, Greek product catalog (ready-made crêpes, sandwiches, drinks...)
management, push endpoints, Stripe fallback.
