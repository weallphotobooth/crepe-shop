// Web Push implemented from scratch on the Web Crypto API:
//  - VAPID (RFC 8292): ES256 JWT signed with our P-256 key
//  - Payload encryption (RFC 8291 / RFC 8188): ECDH + HKDF + AES-128-GCM,
//    Content-Encoding: aes128gcm
// No `web-push` npm package — it depends on Node APIs that don't run in Workers.

import { b64urlDecode, b64urlEncode } from "./crypto";
import type { Env, PushSubscriptionRow } from "./types";

const enc = new TextEncoder();

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
}

// Send to one subscription. Returns false if the subscription is dead (410/404)
// and should be removed from the database.
export async function sendPush(
  env: Env,
  sub: Pick<PushSubscriptionRow, "endpoint" | "p256dh" | "auth">,
  payload: PushPayload
): Promise<boolean> {
  try {
    const body = await encryptPayload(sub, enc.encode(JSON.stringify(payload)));
    const jwt = await vapidJwt(env, new URL(sub.endpoint).origin);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "300",
        Urgency: "high",
      },
      body,
    });
    if (res.status === 404 || res.status === 410) return false; // gone: purge it
    if (!res.ok) console.log(`push: endpoint returned ${res.status}`);
    return true;
  } catch (err) {
    console.log("push: send failed", err);
    return true; // transient failure — keep the subscription
  }
}

// Notify every subscription belonging to a set of users; purge dead endpoints.
export async function pushToUsers(env: Env, userIds: string[], payload: PushPayload): Promise<void> {
  if (userIds.length === 0) return;
  const placeholders = userIds.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN (${placeholders})`
  )
    .bind(...userIds)
    .all<PushSubscriptionRow>();
  for (const sub of results ?? []) {
    const alive = await sendPush(env, sub, payload);
    if (!alive) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
        .bind(sub.endpoint)
        .run();
    }
  }
}

// --------------------------- VAPID (RFC 8292) ------------------------------

let cachedVapidKey: CryptoKey | null = null;

async function vapidJwt(env: Env, audience: string): Promise<string> {
  if (!cachedVapidKey) {
    cachedVapidKey = await crypto.subtle.importKey(
      "pkcs8",
      b64urlDecode(env.VAPID_PRIVATE_KEY) as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
  }
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64urlEncode(
    enc.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: env.VAPID_SUBJECT,
      })
    )
  );
  const data = `${header}.${payload}`;
  // ECDSA via WebCrypto returns the raw r||s (64-byte) signature JWTs expect.
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    cachedVapidKey,
    enc.encode(data)
  );
  return `${data}.${b64urlEncode(sig)}`;
}

// -------------------- aes128gcm encryption (RFC 8291) ----------------------

async function encryptPayload(
  sub: Pick<PushSubscriptionRow, "p256dh" | "auth">,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  const uaPublicRaw = b64urlDecode(sub.p256dh); // 65-byte uncompressed P-256 point
  const authSecret = b64urlDecode(sub.auth); // 16 bytes

  // Ephemeral application-server ECDH key pair.
  const asKeys = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  )) as CryptoKeyPair;
  const asPublicRaw = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeys.publicKey)) as ArrayBuffer
  );

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicRaw as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  // Known workers-types gotcha: EcdhKeyDeriveParams typing doesn't match the
  // runtime's actual `{ name: "ECDH", public: <key> }` shape — cast as any.
  const ecdhSecret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: uaPublicKey } as any,
    asKeys.privateKey,
    256
  );

  // RFC 8291: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret,
  //                      info="WebPush: info" || 0x00 || ua_public || as_public, 32)
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublicRaw, asPublicRaw);
  const ikm = await hkdf(authSecret, new Uint8Array(ecdhSecret), keyInfo, 32);

  // RFC 8188: fresh random 16-byte salt for the content encryption.
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  // Single record; 0x02 is the last-record padding delimiter.
  const record = concat(plaintext, new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, [
    "encrypt",
  ]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      aesKey,
      record as BufferSource
    )
  );

  // aes128gcm binary header: salt(16) | rs(4) | idlen(1) | keyid(=as_public, 65)
  const header = new Uint8Array(16 + 4 + 1 + asPublicRaw.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096); // record size
  header[20] = asPublicRaw.length;
  header.set(asPublicRaw, 21);

  return concat(header, ciphertext);
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

function concat(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}
