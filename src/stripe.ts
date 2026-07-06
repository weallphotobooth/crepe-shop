// Stripe via plain REST (no SDK).
//  - Checkout Sessions for online payment
//  - Webhook signature verified by recomputing HMAC-SHA256 over
//    "<timestamp>.<rawBody>" and comparing to the v1 signature.
// If STRIPE_SECRET_KEY isn't set, checkout silently falls back to pay-on-arrival.

import { hexEncode, hmacSign } from "./crypto";
import type { Env } from "./types";

export function stripeEnabled(env: Env): boolean {
  return Boolean(env.STRIPE_SECRET_KEY);
}

export interface StripeLineItem {
  name: string;
  amountCents: number;
  quantity: number;
}

export async function createCheckoutSession(
  env: Env,
  orderId: string,
  customerEmail: string,
  items: StripeLineItem[]
): Promise<{ id: string; url: string } | null> {
  if (!env.STRIPE_SECRET_KEY) return null;
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("client_reference_id", orderId);
  params.set("customer_email", customerEmail);
  params.set("success_url", `${env.PUBLIC_BASE_URL}/order-status.html?id=${orderId}&paid=1`);
  params.set("cancel_url", `${env.PUBLIC_BASE_URL}/cart.html?cancelled=1`);
  params.set("metadata[order_id]", orderId);
  items.forEach((item, i) => {
    params.set(`line_items[${i}][price_data][currency]`, "usd");
    params.set(`line_items[${i}][price_data][product_data][name]`, item.name);
    params.set(`line_items[${i}][price_data][unit_amount]`, String(item.amountCents));
    params.set(`line_items[${i}][quantity]`, String(item.quantity));
  });

  try {
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    if (!res.ok) {
      console.log(`stripe: create session failed ${res.status}: ${await res.text()}`);
      return null;
    }
    const session = (await res.json()) as { id: string; url: string };
    return { id: session.id, url: session.url };
  } catch (err) {
    console.log("stripe: create session error", err);
    return null;
  }
}

// Verify a Stripe webhook signature. Header format:
//   Stripe-Signature: t=<timestamp>,v1=<hex hmac>,...
export async function verifyStripeSignature(
  env: Env,
  rawBody: string,
  signatureHeader: string | null
): Promise<boolean> {
  if (!env.STRIPE_WEBHOOK_SECRET || !signatureHeader) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      return [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    })
  ) as Record<string, string>;
  const timestamp = parts["t"];
  const v1 = parts["v1"];
  if (!timestamp || !v1) return false;
  // Reject stale events (5 min tolerance, like Stripe's SDK default).
  const age = Math.abs(Math.floor(Date.now() / 1000) - parseInt(timestamp, 10));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = hexEncode(await hmacSign(env.STRIPE_WEBHOOK_SECRET, `${timestamp}.${rawBody}`));
  if (expected.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}
