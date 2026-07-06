#!/usr/bin/env node
// Generate a password hash in the exact format the app uses
// (PBKDF2-SHA256, 100k iterations, Web Crypto — same code as the Worker).
//
// Usage:
//   node scripts/hash-password.mjs "my-new-password"
//
// To reset the owner password, take the printed hash and run:
//   npx wrangler d1 execute crepe-shop-db --local \
//     --command "UPDATE users SET password_hash='<hash>' WHERE role='owner'"
// (use --remote instead of --local for the deployed database)

const password = process.argv[2];
if (!password) {
  console.error('Usage: node scripts/hash-password.mjs "your-password"');
  process.exit(1);
}

const ITERATIONS = 100000;
const enc = new TextEncoder();

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
  "deriveBits",
]);
const bits = await crypto.subtle.deriveBits(
  { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
  key,
  256
);

console.log(`pbkdf2:${ITERATIONS}:${b64url(salt)}:${b64url(new Uint8Array(bits))}`);
