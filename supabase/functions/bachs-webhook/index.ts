// Bachs webhook (update 45): the ONLY place a paid plan gets switched on or extended.
//
// Every request must carry a valid X-Bachs-Signature-V2 ("t=<unix seconds>,v1=<hex>"): HMAC-SHA256 of "<t>.<raw body>"
// with this endpoint's signing secret (BACHS_WEBHOOK_SECRET), no older than 5 minutes. Anything else gets 401.
// Bachs may send the same event more than once: each event id is remembered (billing_webhook_events) and applied once.
//
//   collection.succeeded           → check it again with Bachs (GET /v1/checkout-sessions/{id}), then billing_apply_payment:
//                                    plan on, end date set, payment recorded; receipt email
//   collection.failed              → a failed payment recorded (HQ › Payments); the plan doesn't change
//   checkout.expired               → the checkout marked expired
//   customer.subscription.created  → USD auto-renew: the subscription linked to the studio
//   customer.subscription.updated  → cancelled at period end, past due, or active again
//   customer.subscription.deleted  → no more automatic renewals (the plan runs to its end date, then grace, then Free)
//   invoice.paid                   → a USD renewal: plan extended to the new period end, payment recorded, receipt email
//   invoice.payment_failed         → past due, failed payment recorded
//
// Secrets: BACHS_WEBHOOK_SECRET (Developer Portal › Webhooks › this endpoint), BACHS_SECRET_KEY, RESEND_API_KEY (or BREVO_API_KEY).
// Deploy with verify_jwt off (Bachs has no Supabase login): supabase functions deploy bachs-webhook --no-verify-jwt

import { APP_URL, PLAN_NAME, bachs, db, emailShell, fmtDate, fmtMoney, ownerEmail, para, rows, rpc, sendMail } from "../_shared/bachs.ts";
import { freshEnough, isPaid, parseSignature, sameHex, signedText } from "../_shared/billing.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function verified(raw: string, req: Request) {
  const secret = env("BACHS_WEBHOOK_SECRET");
  if (!secret) return false;
  let sig = parseSignature(req.headers.get("X-Bachs-Signature-V2"));
  // The older pair of headers, if V2 is missing
  if (!sig.v1.length && req.headers.get("X-Bachs-Signature")) sig = { t: Number(req.headers.get("X-Bachs-Timestamp")) || 0, v1: [String(req.headers.get("X-Bachs-Signature")).toLowerCase()] };
  if (!sig.v1.length || !freshEnough(sig.t)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mine = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedText(sig.t, raw))));
  return sig.v1.some((v) => sameHex(mine, v));
}

async function receipt(r: Record<string, any>, studioId: string) {
  try {
    const [s] = await db(`studios?id=eq.${studioId}&select=owner_id,owner_first_name,name,plan_autorenew`);
    const to = s ? await ownerEmail(s.owner_id) : "";
    if (!to) return;
    const plan = PLAN_NAME[r.plan] || "Pro";
    const list: [string, string][] = [
      ["Plan", `Jovita ${plan}, ${r.cycle === "year" ? "yearly" : "monthly"}`],
      ["Amount paid", fmtMoney(r.amount, r.currency)],
      ...(Number(r.credit) > 0 ? [["Credit for unused days", `− ${fmtMoney(r.credit, "NGN")}`] as [string, string]] : []),
      ["Paid until", fmtDate(r.period_end)],
      ["Reference", String(r.reference || r.invoice_id || "")],
      ["Date", fmtDate(new Date())],
    ];
    const html = emailShell({
      eyebrow: "Payment received",
      title: `Thank you, ${String(s.owner_first_name || "there").split(" ")[0]}. You're on ${plan}.`,
      body: para(`We've received your payment for <b>${s.name ? s.name.replace(/[<>&"]/g, "") : "your studio"}</b>. Here's your receipt.`) + rows(list)
        + para(s.plan_autorenew ? `Your plan renews automatically. You can cancel any time in Settings › Plan.` : `We'll email you a link to pay a week before ${fmtDate(r.period_end)}. Nothing is charged automatically.`),
      button: { href: `${APP_URL()}/settings?tab=plan`, text: "See my plan" },
      foot: "This is your receipt from Jovita (HorploadWorks), paid with Bachs.",
    });
    await sendMail(to, s.owner_first_name, `Receipt: Jovita ${plan} · ${fmtMoney(r.amount, r.currency)}`, html);
  } catch (e) { console.error("receipt email", String((e as Error).message)); } // the payment stands either way
}

async function studioBySub(subId: string) {
  if (!subId) return null;
  const [s] = await db(`studios?bachs_subscription_id=eq.${encodeURIComponent(subId)}&select=id,plan,plan_cycle,plan_until,owner_id`);
  return s || null;
}

async function handle(evt: any) {
  const d = evt?.data || {};
  switch (evt?.type) {
    case "collection.succeeded": {
      const ref = String(d.reference || d.metadata?.reference || "");
      if (!ref.startsWith("JV-")) return "not a Jovita plan payment";
      const [c] = await db(`billing_checkouts?reference=eq.${encodeURIComponent(ref)}&select=*`);
      if (!c) return "unknown reference";
      if (!isPaid(d.status)) return `status ${d.status}`;
      // Belt and braces: ask Bachs directly that this checkout really was paid (the signature already proved Bachs sent it)
      const chkId = d.checkout_id || c.checkout_id;
      if (chkId) {
        const chk = await bachs("GET", `/v1/checkout-sessions/${encodeURIComponent(chkId)}`);
        const ok = chk && (String(chk.payment_status || "").toLowerCase() === "succeeded" || String(chk.status || "").toLowerCase() === "completed");
        if (!ok) throw new Error(`checkout ${chkId} not paid yet (${chk?.status}/${chk?.payment_status})`); // 500: Bachs retries later
        if (chk.reference && chk.reference !== ref) throw new Error("reference mismatch");
      }
      const r = await rpc("billing_apply_payment", { p_reference: ref, p_amount: Number(d.amount), p_currency: String(d.currency || "").toUpperCase(), p_checkout_id: chkId || null, p_charge_id: d.charge_id || null, p_subscription_id: null });
      if (!r) return "already applied";
      // A USD subscription this payment replaces: stop it now so it can't charge again
      if (r.replaced_subscription) {
        await bachs("DELETE", `/v1/subscriptions/${encodeURIComponent(r.replaced_subscription)}`, { cancel_at_period_end: false, reason: "Replaced by a new Jovita payment" }).catch((e) => console.error("cancel old subscription", e.message));
      }
      await receipt(r, r.studio_id);
      return "applied";
    }
    case "collection.failed":
    case "collection.underpaid": {
      const ref = String(d.reference || d.metadata?.reference || "");
      const [c] = ref.startsWith("JV-") ? await db(`billing_checkouts?reference=eq.${encodeURIComponent(ref)}&select=studio_id,user_id,plan,cycle,kind`) : [];
      if (!c) return "not ours";
      await db("billing_payments", { method: "POST", prefer: "return=minimal", body: JSON.stringify({
        studio_id: c.studio_id, user_id: c.user_id, plan: c.plan, cycle: c.cycle, kind: c.kind, amount: Number(d.amount) || 0, currency: String(d.currency || "NGN").toUpperCase(),
        provider: "bachs", status: "failed", reference: ref, checkout_id: d.checkout_id || null, charge_id: d.charge_id || null,
        failure_reason: String(d.reason || d.status || evt.type).slice(0, 200), paid_at: new Date().toISOString(),
      }) });
      return "failure recorded";
    }
    case "checkout.expired": {
      const ref = String(d.reference || d.metadata?.reference || "");
      if (ref.startsWith("JV-")) await db(`billing_checkouts?reference=eq.${encodeURIComponent(ref)}&status=eq.open`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ status: "expired" }) });
      return "expired";
    }
    case "customer.subscription.created": {
      const subId = String(d.subscription_id || ""), ref = String(d.metadata?.reference || "");
      if (!subId || !ref.startsWith("JV-")) return "not ours";
      const [c] = await db(`billing_checkouts?reference=eq.${encodeURIComponent(ref)}`, { method: "PATCH", body: JSON.stringify({ subscription_id: subId }) });
      if (!c) return "unknown reference";
      // Already paid (collection.succeeded came first): link it to the studio now
      if (c.status === "paid") await db(`studios?id=eq.${c.studio_id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ bachs_subscription_id: subId, plan_autorenew: true }) });
      return "linked";
    }
    case "customer.subscription.updated": {
      const s = await studioBySub(String(d.subscription_id || ""));
      if (!s) return "unknown subscription";
      const st = String(d.status || "").toLowerCase();
      const patch: Record<string, unknown> = {};
      if (d.cancel_at_period_end) { patch.plan_next = "free"; patch.plan_next_at = d.current_period_end || s.plan_until; patch.plan_autorenew = false; }
      if (st === "past_due" || st === "unpaid") patch.plan_status = "past_due";
      if (st === "active" && !d.cancel_at_period_end) { patch.plan_status = "active"; patch.plan_autorenew = true; }
      if (Object.keys(patch).length) await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify(patch) });
      return "updated";
    }
    case "customer.subscription.deleted": {
      const s = await studioBySub(String(d.subscription_id || ""));
      if (!s) return "unknown subscription";
      await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_autorenew: false, bachs_subscription_id: null, plan_next: "free", plan_next_at: s.plan_until }) });
      return "subscription ended";
    }
    case "invoice.paid": {
      const subId = String(d.subscription?.subscription_id || d.subscription_id || "");
      const s = await studioBySub(subId);
      if (!s) return "first invoice (counted with the checkout) or not ours";
      if (String(d.status || "paid").toLowerCase() !== "paid") return `invoice ${d.status}`;
      // The first invoice of a new subscription is the checkout payment, already counted
      const recent = await db(`billing_payments?studio_id=eq.${s.id}&provider=eq.bachs&status=eq.paid&created_at=gt.${new Date(Date.now() - 6 * 3600e3).toISOString()}&select=id&limit=1`);
      if (recent.length) return "first invoice, already counted";
      const end = d.period_end ? new Date(d.period_end) : null;
      if (!end || Number.isNaN(end.getTime())) throw new Error("invoice without period_end");
      const amount = Number(d.amount_paid || d.total || 0), currency = String(d.currency || "USD").toUpperCase();
      if (d.invoice_id && (await db(`billing_payments?invoice_id=eq.${encodeURIComponent(d.invoice_id)}&status=eq.paid&select=id&limit=1`)).length) return "already recorded";
      await db("billing_payments", { method: "POST", prefer: "return=minimal", body: JSON.stringify({
        studio_id: s.id, plan: s.plan, cycle: s.plan_cycle, kind: "renewal", amount, currency, provider: "bachs", status: "paid",
        reference: String(d.invoice_id || ""), invoice_id: d.invoice_id || null, subscription_id: subId, charge_id: d.charge?.payment_id || d.charge?.id || null,
        period_start: d.period_start || null, period_end: end.toISOString(), paid_at: new Date().toISOString(),
      }) });
      const until = !s.plan_until || new Date(s.plan_until) < end ? end.toISOString() : s.plan_until;
      await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_until: until, plan_status: "active" }) });
      await receipt({ plan: s.plan, cycle: s.plan_cycle, amount, currency, credit: 0, period_end: until, invoice_id: d.invoice_id }, s.id);
      return "renewed";
    }
    case "invoice.payment_failed": {
      const subId = String(d.subscription?.subscription_id || d.subscription_id || "");
      const s = await studioBySub(subId);
      if (!s) return "not ours";
      await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_status: "past_due" }) });
      await db("billing_payments", { method: "POST", prefer: "return=minimal", body: JSON.stringify({
        studio_id: s.id, plan: s.plan, cycle: s.plan_cycle, kind: "renewal", amount: Number(d.amount_remaining || d.total || 0), currency: String(d.currency || "USD").toUpperCase(),
        provider: "bachs", status: "failed", reference: String(d.invoice_id || ""), invoice_id: d.invoice_id || null, subscription_id: subId,
        failure_reason: `Automatic renewal failed (attempt ${d.attempt_count || 1})`, paid_at: new Date().toISOString(),
      }) });
      return "past due";
    }
    default:
      return "ignored";
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const raw = await req.text();
  if (!(await verified(raw, req))) return json({ error: "Bad signature" }, 401);
  let evt: any;
  try { evt = JSON.parse(raw); } catch { return json({ error: "Bad JSON" }, 400); }
  const id = String(evt?.id || "");
  if (!id) return json({ error: "No event id" }, 400);
  // Once per event id: claim it first
  const claimed = await db("billing_webhook_events", { method: "POST", prefer: "resolution=ignore-duplicates,return=representation", body: JSON.stringify({ id, type: String(evt.type || "") }) });
  if (!claimed?.length) return json({ ok: true, duplicate: true });
  try {
    const note = await handle(evt);
    await db(`billing_webhook_events?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ note }) }).catch(() => {});
    return json({ ok: true, note });
  } catch (e) {
    // Give the claim back so Bachs' retry can apply it
    console.error(evt.type, id, String((e as Error).message));
    await db(`billing_webhook_events?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=minimal" }).catch(() => {});
    return json({ error: "Not processed, please retry" }, 500);
  }
});
