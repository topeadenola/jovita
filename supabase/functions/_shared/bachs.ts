// Talking to Bachs (https://docs.bachs.io) and to Supabase, for the billing functions.
// The secret key is only ever read from the function's secrets (BACHS_SECRET_KEY). Test mode is a sk_sandbox_ key,
// live is a sk_live_ key: the base URL follows the key, so going live is only a key change.

const env = (k: string) => Deno.env.get(k) ?? "";
export const APP_URL = () => env("APP_URL") || "https://app.getjovita.com";

export const bachsMode = () => (env("BACHS_SECRET_KEY").startsWith("sk_live_") ? "live" : "test");
const bachsBase = () => (bachsMode() === "live" ? "https://api.bachs.io" : "https://sandbox-api.bachs.io");

export class BachsError extends Error { status = 0; code = ""; }
// One Bachs API call. POSTs carry an Idempotency-Key so a retry never creates a second checkout or product.
export async function bachs(method: string, path: string, body?: unknown, idempotencyKey?: string) {
  const key = env("BACHS_SECRET_KEY");
  if (!key) throw new Error("Payments aren't set up yet (BACHS_SECRET_KEY is missing).");
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const r = await fetch(`${bachsBase()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j: any = null;
  try { j = t ? JSON.parse(t) : null; } catch { j = { message: t.slice(0, 200) }; }
  if (!r.ok) {
    const e = new BachsError(j?.error?.message || j?.message || `Bachs ${r.status}`);
    e.status = r.status; e.code = String(j?.error?.code || j?.code || "");
    throw e;
  }
  return j?.data ?? j;
}

// Supabase with the service key (these functions act for Jovita, after checking who's asking)
const svc = () => ({ Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, apikey: env("SUPABASE_SERVICE_ROLE_KEY"), "Content-Type": "application/json", Accept: "application/json" });
export async function db(path: string, init: RequestInit & { prefer?: string } = {}) {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, { ...init, headers: { ...svc(), Prefer: init.prefer || "return=representation", ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`Database: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
export const rpc = (fn: string, args: Record<string, unknown> = {}) => db(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
export async function ownerEmail(ownerId: string) {
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users/${ownerId}`, { headers: svc() });
  return r.ok ? String((await r.json())?.email || "") : "";
}

// Email through the existing Resend setup (RESEND_API_KEY), with Brevo as the backup, from hello@getjovita.com
export async function sendMail(to: string, name: string | null, subject: string, html: string) {
  const from = { email: "hello@getjovita.com", name: "Jovita" };
  if (env("RESEND_API_KEY")) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${from.name} <${from.email}>`, to: [to], reply_to: from.email, subject, html }),
    });
    if (r.ok) return;
    console.error("Resend failed, trying Brevo:", (await r.text()).slice(0, 200));
  }
  const key = env("BREVO_API_KEY") || env("BREVO");
  if (!key) throw new Error("Email isn't set up (no RESEND_API_KEY or BREVO_API_KEY)");
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender: from, replyTo: from, to: [{ email: to, name: name || undefined }], subject, htmlContent: html }),
  });
  if (!r.ok) throw new Error(`Brevo ${r.status}`);
}

// ---------------------------------------------------------------- emails, in Jovita's usual look
export const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const F = "Figtree,'Segoe UI',Helvetica,Arial,sans-serif", B = "'Bricolage Grotesque','Trebuchet MS',Arial,sans-serif";
export const PLAN_NAME: Record<string, string> = { pro: "Pro", studio: "Studio", free: "Free" };
export const fmtMoney = (amount: number | string, cur: string) => {
  const n = Number(amount);
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  const v = n.toLocaleString("en-GB", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return cur === "NGN" ? `₦${v}` : cur === "USD" ? `$${v}` : `${v} ${cur}`;
};
export const fmtDate = (d: string | Date) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export function emailShell(o: { eyebrow: string; title: string; body: string; button?: { href: string; text: string }; foot?: string }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#F4EFFA">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4EFFA"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:0 8px 18px;font:800 22px/1 ${B};color:#261433">jovita</td></tr>
<tr><td style="background:#fff;border:1px solid #E4DCEE;border-radius:22px;padding:36px 36px 28px">
<p style="margin:0 0 10px;font:800 12px/1 ${F};letter-spacing:1.6px;text-transform:uppercase;color:#8F5A00">${esc(o.eyebrow)}</p>
<h1 style="margin:0 0 16px;font:800 28px/1.15 ${B};color:#261433">${esc(o.title)}</h1>
${o.body}
${o.button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 0"><tr><td style="border-radius:12px;background:#261433"><a href="${esc(o.button.href)}" style="display:inline-block;padding:15px 26px;font:700 16px/1 ${F};color:#fff;text-decoration:none">${esc(o.button.text)}</a></td></tr></table>` : ""}
<p style="margin:22px 0 0;font:400 14px/1.6 ${F};color:#5E5069">Questions? Just reply to this email.</p></td></tr>
<tr><td style="padding:18px 8px 0;font:400 12px/1.6 ${F};color:#5E5069">${esc(o.foot || "You're getting this because you have a Jovita account.")} Jovita · getjovita.com</td></tr></table></td></tr></table></body></html>`;
}
export const para = (html: string) => `<p style="margin:0 0 14px;font:400 16px/1.6 ${F};color:#261433">${html}</p>`;
export function rows(list: [string, string][]) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 4px;border-top:1px solid #E4DCEE">${list.map(([k, v]) =>
    `<tr><td style="padding:10px 0;border-bottom:1px solid #E4DCEE;font:400 15px/1.4 ${F};color:#5E5069">${esc(k)}</td><td align="right" style="padding:10px 0;border-bottom:1px solid #E4DCEE;font:700 15px/1.4 ${F};color:#261433">${esc(v)}</td></tr>`).join("")}</table>`;
}
