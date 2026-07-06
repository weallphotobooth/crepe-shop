#!/usr/bin/env node
// Generate a fresh VAPID (Web Push) P-256 key pair in the formats the app
// expects: public key as raw 65-byte b64url, private key as PKCS8 b64url.
//
// Usage: node scripts/generate-vapid.mjs
// Put the values into wrangler.toml (VAPID_PUBLIC_KEY) and a secret
// (VAPID_PRIVATE_KEY). Existing push subscriptions break if you rotate keys.

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const pub = Buffer.from(await crypto.subtle.exportKey("raw", kp.publicKey)).toString("base64url");
const priv = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString(
  "base64url"
);

console.log("VAPID_PUBLIC_KEY  =", pub);
console.log("VAPID_PRIVATE_KEY =", priv);
