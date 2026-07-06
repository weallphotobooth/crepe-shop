// Email μέσω του REST API της Resend (χωρίς SDK).
// Αν δεν έχει οριστεί RESEND_API_KEY, απλώς καταγράφει και συνεχίζει.

import type { Env } from "./types";

export async function sendEmail(env: Env, to: string, subject: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) {
    console.log(`email: RESEND_API_KEY not set — skipping "${subject}" to ${to}`);
    return;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM || "Ο Μάγος <onboarding@resend.dev>",
        to: [to],
        subject,
        html,
      }),
    });
    if (!res.ok) console.log(`email: Resend returned ${res.status}: ${await res.text()}`);
  } catch (err) {
    console.log("email: send failed", err);
  }
}

const STATUS_COPY: Record<string, { subject: string; line: string }> = {
  preparing: { subject: "Η παραγγελία σου ετοιμάζεται 🍳", line: "Ξεκινήσαμε να ετοιμάζουμε την παραγγελία σου." },
  ready: { subject: "Η παραγγελία σου είναι έτοιμη! 🥞", line: "Η παραγγελία σου είναι έτοιμη." },
  out_for_delivery: { subject: "Η παραγγελία σου είναι καθ' οδόν 🛵", line: "Η παραγγελία σου βγήκε για διανομή." },
  completed: { subject: "Καλή όρεξη! ✨", line: "Η παραγγελία σου ολοκληρώθηκε. Ευχαριστούμε!" },
  cancelled: { subject: "Η παραγγελία σου ακυρώθηκε", line: "Η παραγγελία σου ακυρώθηκε." },
};

export async function sendStatusEmail(
  env: Env,
  to: string,
  customerName: string,
  orderId: string,
  status: string
): Promise<void> {
  const copy = STATUS_COPY[status];
  if (!copy) return;
  const link = `${env.PUBLIC_BASE_URL}/order-status.html?id=${orderId}`;
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:520px;margin:0 auto;background:#f5f5f5;padding:32px;border-radius:10px;color:#3d4348">
      <h1 style="margin:0 0 8px;color:#8c1c24">Ο Μάγος</h1>
      <p>Γεια σου ${escapeHtml(customerName)},</p>
      <p>${copy.line}</p>
      <p style="margin:24px 0">
        <a href="${link}" style="background:#5a9e31;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">
          Δες την πορεία της παραγγελίας
        </a>
      </p>
      <p style="font-size:12px;color:#8b9198">Παραγγελία ${orderId.slice(0, 8)} · Ο Μάγος</p>
    </div>`;
  await sendEmail(env, to, copy.subject, html);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
