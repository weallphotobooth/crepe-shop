/* Κοινές βοηθητικές συναρτήσεις: API, header, καλάθι, websockets, push. */
(function () {
  "use strict";

  var CART_KEY = "magos-cart";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function money(cents) {
    return (cents / 100).toFixed(2) + " €";
  }

  async function api(path, options) {
    var opts = Object.assign({ headers: {} }, options);
    if (opts.body && typeof opts.body !== "string") {
      opts.body = JSON.stringify(opts.body);
      opts.headers["Content-Type"] = "application/json";
    }
    var res = await fetch(path, opts);
    var data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      var err = new Error((data && data.error) || ("Το αίτημα απέτυχε (" + res.status + ")"));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  var mePromise = null;
  function getMe(force) {
    if (!mePromise || force) {
      mePromise = api("/api/auth/me").then(function (d) { return d.user; }).catch(function () { return null; });
    }
    return mePromise;
  }

  function toast(message, kind) {
    var host = document.getElementById("toasts");
    if (!host) {
      host = document.createElement("div");
      host.id = "toasts";
      document.body.appendChild(host);
    }
    var el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = message;
    host.appendChild(el);
    setTimeout(function () { el.remove(); }, 4200);
  }

  // ------------------------------------------------------------------ cart
  function cartGet() {
    try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch (_) { return []; }
  }
  function cartSet(items) { localStorage.setItem(CART_KEY, JSON.stringify(items)); updateCartBadge(); }
  function cartAdd(item) {
    var items = cartGet();
    if (item.productId) {
      var same = items.find(function (it) { return it.productId === item.productId; });
      if (same) { same.quantity = Math.min(20, same.quantity + item.quantity); cartSet(items); return; }
    }
    items.push(item);
    cartSet(items);
  }
  function cartCount() { return cartGet().reduce(function (n, it) { return n + (it.quantity || 1); }, 0); }
  function cartClear() { cartSet([]); }
  function updateCartBadge() {
    var badge = document.querySelector(".cart-badge");
    if (badge) {
      var n = cartCount();
      badge.textContent = n;
      badge.style.display = n ? "" : "none";
    }
  }

  // ---------------------------------------------------------------- header
  async function renderHeader(active) {
    var host = document.getElementById("site-header");
    if (!host) return;
    var me = await getMe();
    function link(href, label, key, extra) {
      return '<a href="' + href + '"' + (active === key ? ' class="active"' : "") + ">" + label + (extra || "") + "</a>";
    }
    var right = "";
    right += link("/cart.html", "Καλάθι", "cart", ' <span class="cart-badge" style="display:none">0</span>');
    if (me) right += link("/orders.html", "Οι παραγγελίες μου", "orders");
    if (me && me.role === "owner") {
      right += link("/owner.html", "Πίνακας", "owner");
      right += link("/owner-menu.html", "Διαχείριση Μενού", "owner-menu");
    }
    if (me) right += '<a href="#" id="logout-link">Αποσύνδεση (' + esc(me.name.split(" ")[0]) + ")</a>";
    else {
      right += link("/login.html", "Σύνδεση", "login");
      right += link("/signup.html", "Εγγραφή", "signup");
    }
    host.innerHTML =
      '<div class="brandbar"><div class="wrap">' +
        '<a class="brand" href="/">Ο ΜΑΓΟΣ<small>ΚΡΕΠΕΡΙ</small></a>' +
        '<nav class="brand-nav">' + right + "</nav>" +
      "</div></div>" +
      '<div class="tabbar"><div class="wrap">' +
        '<a class="tab-link' + (active === "menu" ? " active" : "") + '" href="/">Μενού</a>' +
        '<a class="tab-link" href="/#info">Πληροφορίες</a>' +
      "</div></div>";
    updateCartBadge();
    var logout = document.getElementById("logout-link");
    if (logout) {
      logout.addEventListener("click", async function (e) {
        e.preventDefault();
        await api("/api/auth/logout", { method: "POST" });
        location.href = "/";
      });
    }
    return me;
  }

  // ------------------------------------------------------- κατηγορίες μενού
  var CATEGORIES = [
    { key: "offers", label: "SUPER Προσφορές" },
    { key: "sandwich", label: "Σάντουιτς - Hot Dog", subs: ["Έτοιμα Σάντουιτς", "Φτιάξε το Δικό σου"] },
    { key: "savory_crepe", label: "Έτοιμες Κρέπες Αλμυρές", subs: ["Κανονική", "Mini"] },
    { key: "sweet_crepe", label: "Έτοιμες Κρέπες Γλυκές", subs: ["Κανονική", "Mini"] },
    { key: "byo", label: "Φτιάξε τη δική σου κρέπα", subs: ["Κανονική"] },
    { key: "dips", label: "Dip - Αλοιφές" },
    { key: "fries", label: "Πατάτες" },
    { key: "burgers", label: "Burgers" },
    { key: "juices", label: "Χυμοί" },
    { key: "soft", label: "Αναψυκτικά" },
    { key: "drinks", label: "Ποτά", note: "ΠΡΟΣΟΧΗ: Απαγορεύεται η κατανάλωση αλκοόλ από άτομα κάτω των 18 ετών!" },
  ];

  var EMOJI_RULES = [
    [/pizza/i, "🍕"], [/hot ?dog/i, "🌭"], [/burger/i, "🍔"],
    [/σάντουιτς|ψωμάκι|μπαζούκας/i, "🥪"],
    [/dip |σως|κέτσαπ|μαγιονέζα|μουστάρδα|αλοιφ/i, "🥣"],
    [/πατάτες|πατατάκια/i, "🍟"], [/μπύρα|beer/i, "🍺"], [/νερό/i, "💧"],
    [/cola|coca/i, "🥤"], [/sprite|σόδα|αναψυκτικ/i, "🥤"],
    [/πορτοκαλ/i, "🍊"], [/amita|χυμ/i, "🧃"],
    [/ομελετοκρέπα|ομελέτα|αυγό/i, "🍳"],
    [/κρέπα|crepe|crêpe/i, "🥞"],
    [/μπανάνα/i, "🍌"], [/φράουλ/i, "🍓"], [/μπισκότο|lotus/i, "🍪"],
    [/σοκολάτα|bueno|πραλίνα/i, "🍫"],
    [/τυρί|φέτα|cheddar|gouda|philadelphia|τυρο/i, "🧀"],
    [/ζαμπόν|μπέικον|λουκάνικο|γαλοπούλα/i, "🥓"],
    [/κοτόπουλο|κοτομπουκ/i, "🍗"], [/μανιτάρι/i, "🍄"], [/ντομάτα/i, "🍅"],
    [/μέλι/i, "🍯"], [/καραμέλα/i, "🍮"], [/φυστικ|αμύγδαλο|καρύδια/i, "🥜"],
    [/σταφίδες/i, "🍇"], [/παγωτό/i, "🍨"], [/σαντιγί/i, "🍦"],
    [/ελιές/i, "🫒"], [/πιπεριά/i, "🫑"], [/καλαμπόκι/i, "🌽"], [/κανέλα/i, "✨"],
  ];
  // Εικόνα οντότητας αν υπάρχει, αλλιώς emoji.
  function thumbHtml(entity) {
    if (entity.image_ver) {
      return '<img src="/api/images/' + entity.id + '?v=' + encodeURIComponent(entity.image_ver) + '" alt="" loading="lazy" />';
    }
    return emojiFor(entity.name);
  }

  function emojiFor(name) {
    for (var i = 0; i < EMOJI_RULES.length; i++) if (EMOJI_RULES[i][0].test(name)) return EMOJI_RULES[i][1];
    return "🍽️";
  }

  // ------------------------------------------------------------ websockets
  function wsConnect(params, onMessage, onOpen) {
    var ws = null, closed = false, pingTimer = null;
    function connect() {
      if (closed) return;
      var proto = location.protocol === "https:" ? "wss://" : "ws://";
      ws = new WebSocket(proto + location.host + "/ws?" + params);
      ws.addEventListener("open", function () {
        if (onOpen) onOpen();
        clearInterval(pingTimer);
        pingTimer = setInterval(function () {
          if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
        }, 30000);
      });
      ws.addEventListener("message", function (e) {
        if (e.data === "pong") return;
        try { onMessage(JSON.parse(e.data)); } catch (_) {}
      });
      ws.addEventListener("close", function () {
        clearInterval(pingTimer);
        if (!closed) setTimeout(connect, 2500);
      });
      ws.addEventListener("error", function () { try { ws.close(); } catch (_) {} });
    }
    connect();
    return { close: function () { closed = true; clearInterval(pingTimer); if (ws) ws.close(); } };
  }

  // ------------------------------------------------------------- web push
  function pushSupported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  function b64ToU8(base64) {
    var pad = "=".repeat((4 - (base64.length % 4)) % 4);
    var raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }
  async function enablePush() {
    if (!pushSupported()) throw new Error("Ο browser δεν υποστηρίζει ειδοποιήσεις push.");
    var perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("Δεν δόθηκε άδεια για ειδοποιήσεις.");
    var reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    var d = await api("/api/push/vapid-public-key");
    var sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(d.key) });
    }
    var json = sub.toJSON();
    await api("/api/push/subscribe", { method: "POST", body: { endpoint: json.endpoint, keys: json.keys } });
    return true;
  }
  async function pushEnabled() {
    if (!pushSupported()) return false;
    var reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    var sub = await reg.pushManager.getSubscription();
    return Boolean(sub) && Notification.permission === "granted";
  }

  var STATUS_META = {
    received: { label: "Ελήφθη", icon: "📩", desc: "Λάβαμε την παραγγελία σου." },
    preparing: { label: "Ετοιμάζεται", icon: "🍳", desc: "Στην κρεπιέρα αυτή τη στιγμή." },
    ready: { label: "Έτοιμη", icon: "🥞", desc: "Μόλις ετοιμάστηκε." },
    out_for_delivery: { label: "Σε διανομή", icon: "🛵", desc: "Έρχεται σε εσένα." },
    completed: { label: "Ολοκληρώθηκε", icon: "✨", desc: "Καλή όρεξη!" },
    cancelled: { label: "Ακυρώθηκε", icon: "🚫", desc: "Η παραγγελία ακυρώθηκε." },
  };
  function statusFlow(fulfillmentType) {
    return fulfillmentType === "delivery"
      ? ["received", "preparing", "ready", "out_for_delivery", "completed"]
      : ["received", "preparing", "ready", "completed"];
  }

  window.Shop = {
    esc: esc, money: money, api: api, getMe: getMe, toast: toast,
    renderHeader: renderHeader, emojiFor: emojiFor, thumbHtml: thumbHtml, CATEGORIES: CATEGORIES,
    cartGet: cartGet, cartSet: cartSet, cartAdd: cartAdd, cartCount: cartCount,
    cartClear: cartClear, updateCartBadge: updateCartBadge,
    wsConnect: wsConnect, pushSupported: pushSupported, enablePush: enablePush, pushEnabled: pushEnabled,
    STATUS_META: STATUS_META, statusFlow: statusFlow,
  };
})();
