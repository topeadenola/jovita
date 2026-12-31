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
export const PLAN_NAME: Record<string, string> = { pro: "Pro", studio: "Studio", free: "Free", storage: "extra storage" };
export const fmtMoney = (amount: number | string, cur: string) => {
  const n = Number(amount);
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  const v = n.toLocaleString("en-GB", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return cur === "NGN" ? `₦${v}` : cur === "USD" ? `$${v}` : cur === "GHS" ? `GH₵${v}` : cur === "TZS" ? `TSh ${v}` : cur === "XOF" ? `${v.replace(/,/g, " ")} F CFA` : `${v} ${cur}`;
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

// ---------------------------------------------------------------- receipt, and switching a plan on once Bachs says it's paid
export async function receipt(r: Record<string, any>, studioId: string) {
  try {
    const [s] = await db(`studios?id=eq.${studioId}&select=owner_id,owner_first_name,name,plan_autorenew`);
    const to = s ? await ownerEmail(s.owner_id) : "";
    if (!to) return;
    const plan = PLAN_NAME[r.plan] || "Pro";
    const extra = r.plan === "storage";
    const list: [string, string][] = [
      extra ? ["For", `${r.gb || 250} GB of extra gallery storage, one month`] : ["Plan", `Jovita ${plan}, ${r.cycle === "year" ? "yearly" : "monthly"}`],
      ["Amount paid", fmtMoney(r.amount, r.currency)],
      ...(Number(r.credit) > 0 ? [["Credit for unused days", `− ${fmtMoney(r.credit, "NGN")}`] as [string, string]] : []),
      ["Paid until", fmtDate(r.period_end)],
      ["Reference", String(r.reference || r.invoice_id || "")],
      ["Date", fmtDate(new Date())],
    ];
    const html = emailShell({
      eyebrow: "Payment received",
      title: extra ? `Thank you, ${String(s.owner_first_name || "there").split(" ")[0]}. Your extra ${r.gb || 250} GB is ready.` : `Thank you, ${String(s.owner_first_name || "there").split(" ")[0]}. You're on ${plan}.`,
      body: para(`We've received your payment for <b>${s.name ? s.name.replace(/[<>&"]/g, "") : "your studio"}</b>. Here's your receipt.`) + rows(list)
        + para(extra ? `Your extra space lasts until ${fmtDate(r.period_end)}. To keep it longer, pay for another month in Settings › Plan. Nothing is charged automatically.`
          : s.plan_autorenew ? `Your plan renews automatically. You can cancel any time in Settings › Plan.` : `We'll email you a link to pay a week before ${fmtDate(r.period_end)}. Nothing is charged automatically.`),
      button: { href: `${APP_URL()}/settings?tab=plan`, text: "See my plan" },
      foot: "This is your receipt from Jovita (HorploadWorks), paid with Bachs.",
    });
    await sendMail(to, s.owner_first_name, `Receipt: Jovita ${extra ? `extra storage (${r.gb || 250} GB)` : plan} · ${fmtMoney(r.amount, r.currency)}`, html);
  } catch (e) { console.error("receipt email", String((e as Error).message)); } // the payment stands either way
}

// A note to Jovita HQ (hello@getjovita.com) for every payment that comes in
export async function notifyHQ(r: Record<string, any>, studioId: string) {
  try {
    const [s] = await db(`studios?id=eq.${studioId}&select=name,owner_first_name,owner_id`);
    const who = s ? await ownerEmail(s.owner_id) : "";
    const plan = PLAN_NAME[r.plan] || "Pro";
    const kind = r.kind === "renewal" ? "renewal" : r.kind === "upgrade" ? "upgrade" : "new plan";
    const html = emailShell({
      eyebrow: "New payment",
      title: `${s?.name || "A studio"} paid for ${plan}`,
      body: rows([
        ["Studio", String(s?.name || studioId)],
        ["Owner", `${s?.owner_first_name || ""} ${who ? `(${who})` : ""}`.trim()],
        ["Plan", r.plan === "storage" ? `Extra storage, ${r.gb || 250} GB for one month` : `${plan}, ${r.cycle === "year" ? "yearly" : "monthly"} (${kind})`],
        ["Amount", fmtMoney(r.amount, r.currency)],
        ["Paid until", fmtDate(r.period_end)],
        ["Reference", String(r.reference || r.invoice_id || "")],
      ]),
      button: { href: `${APP_URL()}/admin/`, text: "Open Jovita HQ" },
      foot: "Sent to Jovita HQ for every plan payment.",
    });
    await sendMail("hello@getjovita.com", "Jovita HQ", `New payment: ${s?.name || "a studio"} · ${plan} · ${fmtMoney(r.amount, r.currency)}`, html);
  } catch (e) { console.error("HQ payment note", String((e as Error).message)); }
}

// To the studio owner when a payment didn't go through, with a button to try again
export async function failedEmail(studioId: string, o: { plan: string; amount: number; currency: string; auto?: boolean }) {
  try {
    const [s] = await db(`studios?id=eq.${studioId}&select=owner_id,owner_first_name`);
    const to = s ? await ownerEmail(s.owner_id) : "";
    if (!to) return;
    const plan = PLAN_NAME[o.plan] || "Pro";
    const html = emailShell({
      eyebrow: "Payment didn't go through",
      title: `Hi ${String(s.owner_first_name || "there").split(" ")[0]}, your payment for ${plan} didn't go through`,
      body: para(o.auto
        ? `We couldn't take your automatic payment of <b>${esc(fmtMoney(o.amount, o.currency))}</b> for Jovita ${plan}. Bachs will try again, or you can pay now so nothing changes.`
        : `Your payment of <b>${esc(fmtMoney(o.amount, o.currency))}</b> for Jovita ${plan} didn't go through, so no money was taken for it and your plan hasn't changed. You can try again with the same or another way to pay.`),
      button: { href: o.plan === "storage" ? `${APP_URL()}/settings?tab=plan` : `${APP_URL()}/settings?tab=plan&buy=${o.plan}`, text: "Try again" },
      foot: "Payments for Jovita are handled by Bachs for HorploadWorks.",
    });
    await sendMail(to, s.owner_first_name, `Your Jovita ${plan} payment didn't go through`, html);
  } catch (e) { console.error("failed-payment email", String((e as Error).message)); }
}

// Ask Bachs directly whether one of Jovita's checkouts was paid, and if so switch the plan on (same step as the webhook,
// billing_apply_payment, which applies each payment once). Used when the pop-up says paid or the Plan page opens, so a
// late or missing webhook never leaves someone who paid on their old plan.
//   → "applied" | "already" | "unpaid" | "no-checkout"
export async function confirmCheckout(c: Record<string, any>) {
  if (c.status === "paid") return "already";
  if (!c.checkout_id) return "no-checkout";
  const chk = await bachs("GET", `/v1/checkout-sessions/${encodeURIComponent(c.checkout_id)}`);
  const ps = String(chk?.payment_status || "").toLowerCase(), st = String(chk?.status || "").toLowerCase();
  const paid = ps === "succeeded" || ps === "paid" || st === "completed" || st === "paid";
  if (!paid) {
    if (st === "expired") await db(`billing_checkouts?reference=eq.${encodeURIComponent(c.reference)}&status=eq.open`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ status: "expired" }) });
    return "unpaid";
  }
  if (chk.reference && chk.reference !== c.reference) throw new Error("reference mismatch");
  // Bachs created this session at our fixed price and says it's fully paid, so record that price (Bachs' own figures can
  // come in other units, e.g. kobo)
  const r = await rpc("billing_apply_payment", { p_reference: c.reference, p_amount: Number(c.amount), p_currency: String(c.currency), p_checkout_id: c.checkout_id,
    p_charge_id: chk?.charge_id || chk?.payment_id || null, p_subscription_id: chk?.subscription_id || null });
  if (!r) return "already";
  if (r.replaced_subscription) {
    await bachs("DELETE", `/v1/subscriptions/${encodeURIComponent(r.replaced_subscription)}`, { cancel_at_period_end: false, reason: "Replaced by a new Jovita payment" }).catch((e) => console.error("cancel old subscription", e.message));
  }
  await receipt(r, r.studio_id);
  await notifyHQ(r, r.studio_id);
  return "applied";
}
