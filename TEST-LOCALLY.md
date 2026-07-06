# Test it on your computer — no Cloudflare login needed

Everything (site, database, realtime) runs locally. You only need
**Node.js** (nodejs.org, LTS version).

## The easy way

Double-click **`start-windows.bat`** (Windows) or **`start-mac.command`**
(macOS — first time: right-click → Open). It installs dependencies, sets up
the local database, starts the shop, and opens your browser at
**http://localhost:8799**. Keep the black window open; close it (or press
Ctrl+C) to stop.

## The manual way

```bash
npm install
npm run migrate:local
npm run dev          # then open http://localhost:8799
```

## A 5-minute test script

1. **Be the customer.** On http://localhost:8799 click *Build your crêpe* →
   sign up with any email/password (it stays on your machine).
   Pick a base, tap a few toppings — watch the price update — *Add to
   order*, then *Go to checkout*. Choose pickup, pay on arrival, *Place
   order*. You land on the live status page.
2. **Be the owner.** Open a **different browser** (or a private/incognito
   window) at http://localhost:8799/login.html and log in:
   - email: `weallphotobooth@gmail.com`
   - password: `pvtNWbxw4MDb`

   Your order is already on the dashboard — new ones arrive instantly with
   a chime. Click *Start preparing 🍳*.
3. **Watch both windows.** The customer's status page moves to "Preparing"
   by itself — no refresh. Keep clicking through to *Complete ✨*.
4. **Try the menu manager** (`/owner-menu.html`): add "Goat Cheese", then
   reload the customer's build page — it's there. Hide it — it's gone.
5. **Try cancelling:** place another order and hit *Cancel order* while
   it's still "Received". Once the owner starts preparing, the button is
   gone.

Notes for local testing: browser push notifications require HTTPS in most
browsers, so test those after deploying (localhost works in Chrome).
Email/Stripe are intentionally off until you add API keys — see SETUP.md.

## Ελληνικό μενού / Menu management

The whole customer site is in Greek and mirrors the shop's real catalog
(SUPER Προσφορές, Σάντουιτς - Hot Dog, Έτοιμες Κρέπες Αλμυρές/Γλυκές σε
Κανονική & Mini, Φτιάξε τη δική σου κρέπα, Dip - Αλοιφές, Πατάτες, Burgers,
Χυμοί, Αναψυκτικά, Ποτά). As the owner, open **Διαχείριση Μενού** — the
first tab manages catalog products (add/edit/hide/delete, ΠΡΟΤΕΙΝΕΤΑΙ star),
the second manages the build-your-own ingredients. Every change is visible
to customers immediately.

## Φωτογραφίες προϊόντων

Στη **Διαχείριση Μενού**, πάτησε τον στρογγυλό κύκλο (εικονίδιο) δίπλα σε
οποιοδήποτε προϊόν ή υλικό για να ανεβάσεις φωτογραφία (JPEG/PNG/WebP).
Η εικόνα σμικρύνεται αυτόματα στον browser, αποθηκεύεται στη βάση D1
(χωρίς εξωτερικές υπηρεσίες) και εμφανίζεται αμέσως στο μενού των πελατών
και στον builder. Το κουμπί «📷✕» την αφαιρεί και επανέρχεται το emoji.
