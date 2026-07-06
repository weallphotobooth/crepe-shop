export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ORDER_HUB: DurableObjectNamespace;
  PUBLIC_BASE_URL: string;
  SESSION_SECRET: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}

export interface SessionUser {
  sub: string; // user id
  email: string;
  name: string;
  role: "customer" | "owner";
  exp: number;
}

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  phone: string | null;
  default_address: string | null;
  role: "customer" | "owner";
  created_at: string;
}

export interface IngredientRow {
  id: string;
  name: string;
  category: "base" | "sweet" | "savory" | "extra";
  price_cents: number;
  active: number;
  sort_order: number;
  image_ver?: string | null;
}

export interface OrderRow {
  id: string;
  user_id: string;
  status: OrderStatus;
  fulfillment_type: "delivery" | "pickup";
  customer_name: string;
  phone: string;
  address: string | null;
  payment_method: "online" | "cash";
  payment_status: "pending" | "paid" | "failed";
  notes: string | null;
  subtotal_cents: number;
  total_cents: number;
  stripe_session_id: string | null;
  created_at: string;
  updated_at: string;
}

export type OrderStatus =
  | "received"
  | "preparing"
  | "ready"
  | "out_for_delivery"
  | "completed"
  | "cancelled";

export interface OrderItemRow {
  id: string;
  order_id: string;
  crepe_name: string;
  base_id: string | null;
  ingredients_json: string;
  quantity: number;
  unit_price_cents: number;
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
}

export interface ProductRow {
  id: string;
  name: string;
  category: string;
  subcategory: string | null;
  description: string | null;
  price_cents: number;
  original_price_cents: number | null;
  active: number;
  recommended: number;
  sort_order: number;
  image_ver?: string | null;
}
