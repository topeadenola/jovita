// Paying for Pro or Studio with Bachs (update 45). Called by the signed-in app (its login token is checked here).
//
//   POST { action: "quote", plan, cycle, currency, auto_renew }    → what they'd pay now (credit for unused days included)
//   POST { action: "checkout", plan, cycle, currency, auto_renew } → { url }: the Bachs payment page
//   POST { action: "cancel" }                                       → the plan ends at the end of the paid period
//   POST { action: "resume" }                                       → undo that (naira plans; USD subscriptions can't be revived)
//   POST { action: "switch", plan: "pro" }                          → a smaller plan from the next payment
//   POST { action: "sweep" }   (no login; pg_cron)              → the same check for every open checkout from the last 2 days
//   POST { action: "addon" }                                       → { url }: Bachs payment page for one month of extra storage
//        (250 GB for ₦7,500, from billing_settings; paid plans only). Paying again adds another month.
//   POST { action: "confirm" }                                      → asks Bachs about this studio's open checkouts (last 2 days);
//        any that were paid switch the plan on now → { applied, plan, plan_status, plan_until }. A safety net for the webhook.
//
// Prices are worked out HERE from the database (naira base, saved rates, buffer, offers), never taken from the browser.
// A plan switches on only once Bachs itself confirms the money: through bachs-webhook, or "confirm" asking Bachs directly.
//
// Secrets: BACHS_SECRET_KEY (sk_sandbox_… for test mode, sk_live_… for live). Provided: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY.

import { APP_URL, BachsError, bachs, confirmCheckout, db, rpc } from "../_shared/bachs.ts";
import { MOMO, type Pricing, afterCredit, bachsAmount, baseNgn, bonusDays, convert, creditFor, foundingNgn, kindOf, newReference } from "../_shared/billing.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const PLAN_NAME: Record<string, string> = { pro: "Pro", studio: "Studio" };

// The currency to charge: naira, US dollars by card, or a mobile money currency. Refused if Bachs doesn't take it for us today.
function currencyOf(v: unknown, p: Pricing) {
  const cur = String(v || "NGN");
  if (cur === "USD") { if (!p?.usd_enabled) throw new Error("Paying in US dollars isn't available yet. Please pay in naira."); return cur; }
  if (MOMO[cur]) { if (!(p?.momo || []).includes(cur)) throw new Error("Mobile money isn't available right now. Please choose another way to pay."); return cur; }
  return "NGN";
}
// What Bachs is asked to charge. Mobile money prices only offer mobile money, so the page matches what Jovita said.
const priceFor = (currency: string, amount: number) => ({ pricing: { currency, amount: bachsAmount(currency, amount) }, ...(MOMO[currency] ? { payment_method_types: [MOMO[currency]] } : {}) });

type Studio = { id: string; name: string; owner_first_name: string | null; plan: string; plan_status: string; plan_until: string | null; plan_cycle: string | null;
  billing_provider: string | null; plan_autorenew: boolean; plan_next: string | null; bachs_subscription_id: string | null; suspended: boolean };

// The price for one plan and period, for this studio, right now
async function work(s: Studio, b: Record<string, unknown>) {
  const plan = String(b.plan), cycle = String(b.cycle);
  if (!["pro", "studio"].includes(plan)) throw new Error("Choose Pro or Studio.");
  if (!["month", "year"].includes(cycle)) throw new Error("Choose monthly or yearly.");
  const pricing: Pricing = await rpc("billing_pricing");
  const currency = currencyOf(b.currency, pricing);
  const autoRenew = currency === "USD" && b.auto_renew === true;
  const paid = s.billing_provider === "bachs" && s.plan !== "free" && ["active", "past_due"].includes(s.plan_status);
  let kind = kindOf({ plan: s.plan, paid }, plan);
  if (kind === "downgrade" && s.plan_next === plan) kind = "renewal"; // paying for the smaller plan they already switched to
  if (kind === "downgrade") throw new Error("A smaller plan starts at your next payment. Use \"Switch plan\" instead.");
  if (kind === "renewal" && s.plan_autorenew && s.bachs_subscription_id) throw new Error("Your plan already renews automatically.");
  const founding = plan === "pro" && cycle === "month" ? await rpc("founding_price", { p_studio: s.id }).catch(() => null) : null; // null before update 52
  const priceNgn = foundingNgn(baseNgn(pricing, plan, cycle, kind !== "renewal"), founding, plan, cycle);
  if (!priceNgn) throw new Error("That plan has no price yet.");

  // Upgrades: the unused part of what they paid for the current period
  let credit = 0;
  if (kind === "upgrade" && s.plan_until && new Date(s.plan_until).getTime() > Date.now()) {
    const [last] = await db(`billing_payments?studio_id=eq.${s.id}&provider=eq.bachs&status=eq.paid&period_end=gt.${new Date().toISOString()}&order=paid_at.desc&limit=1&select=amount,currency,period_start,period_end`);
    if (last) {
      const paidNgn = last.currency === "NGN" ? Number(last.amount) : Number(last.amount) * Number(pricing.rates?.[last.currency] || 0);
      credit = creditFor({ paidNgn, periodStart: last.period_start, periodEnd: new Date(s.plan_until) < new Date(last.period_end) ? s.plan_until : last.period_end });
    }
  }
  let amount: number, bonus = 0;
  if (currency === "NGN") amount = afterCredit(priceNgn, credit, "NGN");
  else {
    const price = convert(priceNgn, currency, pricing.rates, pricing.buffer_pct);
    if (!price) throw new Error("Today's exchange rate isn't saved yet. Please pay in naira.");
    if (autoRenew) { amount = price; bonus = bonusDays(credit, priceNgn, cycle); } // a subscription keeps its first price, so credit becomes days
    else amount = afterCredit(price, credit > 0 ? Math.floor(credit / Number(pricing.rates[currency])) : 0, currency);
  }
  return { plan, cycle, currency, autoRenew, kind, priceNgn, credit, bonus, amount, usdEnabled: !!pricing.usd_enabled, buffer: Number(pricing.buffer_pct) || 0, rates: pricing.rates };
}

// USD auto-renew: a Bachs product with a billing cycle, one per plan, period and price
async function productFor(plan: string, cycle: string, amount: number) {
  const [have] = await db(`bachs_products?plan=eq.${plan}&cycle=eq.${cycle}&currency=eq.USD&amount=eq.${amount.toFixed(2)}&select=product_id`);
  if (have?.product_id) return have.product_id as string;
  const p = await bachs("POST", "/v1/products", {
    name: `Jovita ${PLAN_NAME[plan]} (${cycle === "year" ? "yearly" : "monthly"})`,
    description: `Jovita ${PLAN_NAME[plan]} plan, renews every ${cycle}.`,
    price: { currency: "USD", amount: amount.toFixed(2) },
    billing_cycle: { interval: cycle, frequency: 1 },
    metadata: { app: "jovita", plan, cycle },
  }, `jovita-product-${plan}-${cycle}-usd-${amount.toFixed(2)}`);
  const id = String(p?.id || "");
  if (!id) throw new Error("Bachs didn't return a product.");
  await db("bachs_products", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: JSON.stringify({ plan, cycle, currency: "USD", amount, product_id: id }) });
  return id;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* empty */ }
  try {
    // Background sweep (pg_cron, every 5 minutes): ask Bachs about every open checkout from the last 2 days and switch on
    // any that were paid. Needs no login: it only acts on what Bachs itself confirms, and each payment applies once.
    if (b.action === "sweep") {
      const since = new Date(Date.now() - 2 * 864e5).toISOString();
      const open = await db(`billing_checkouts?status=eq.open&checkout_id=not.is.null&created_at=gt.${since}&order=created_at.desc&limit=50&select=*`);
      const out: Record<string, number> = {};
      for (const c of open) {
        let r = "error";
        try { r = await confirmCheckout(c); } catch (e) { console.error("sweep", c.reference, String((e as Error).message)); }
        out[r] = (out[r] || 0) + 1;
      }
      return json({ ok: true, checked: open.length, ...out });
    }
    // Who's asking: their own login token, checked with Supabase
    const ur = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: req.headers.get("Authorization") || "", apikey: env("SUPABASE_ANON_KEY") } });
    if (!ur.ok) return json({ error: "Please sign in again." }, 401);
    const user = await ur.json();
    const [s]: Studio[] = await db(`studios?owner_id=eq.${user.id}&select=id,name,owner_first_name,plan,plan_status,plan_until,plan_cycle,billing_provider,plan_autorenew,plan_next,bachs_subscription_id,suspended&limit=1`);
    if (!s) return json({ error: "We couldn't find your studio." }, 404);
    if (s.suspended) return json({ error: "Your studio is paused. Please contact Jovita support." }, 403);

    if (b.action === "quote") {
      const w = await work(s, b);
      return json({ amount: w.amount, currency: w.currency, credit: w.credit, bonus_days: w.bonus, kind: w.kind, price_ngn: w.priceNgn, auto_renew: w.autoRenew, usd_enabled: w.usdEnabled });
    }

    if (b.action === "checkout") {
      const w = await work(s, b);
      const reference = newReference(s.id, w.plan, w.cycle);
      await db("billing_checkouts", { method: "POST", prefer: "return=minimal", body: JSON.stringify({
        reference, studio_id: s.id, user_id: user.id, plan: w.plan, cycle: w.cycle, currency: w.currency, amount: w.amount,
        credit: w.credit, bonus_days: w.bonus, auto_renew: w.autoRenew, kind: w.kind,
      }) });
      const metadata = { app: "jovita", studio_id: s.id, plan: w.plan, cycle: w.cycle, kind: w.kind, reference };
      const customer = { email: user.email, name: String(s.owner_first_name || s.name || "").slice(0, 100) || undefined };
      const back = `${APP_URL()}/settings?tab=plan`;
      const body: Record<string, unknown> = { customer, reference, metadata, success_url: `${back}&paid=1`, cancel_url: back, expires_in_minutes: 60 };
      if (w.autoRenew) body.product_cart = [{ product_id: await productFor(w.plan, w.cycle, w.amount), quantity: 1 }];
      else Object.assign(body, priceFor(w.currency, w.amount));
      const chk = await bachs("POST", "/v1/checkout-sessions", body, `jovita-checkout-${reference}`);
      const url = String(chk?.checkout_url || "");
      if (!url) throw new Error("Bachs didn't return a payment page.");
      await db(`billing_checkouts?reference=eq.${encodeURIComponent(reference)}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ checkout_id: chk.checkout_id || null }) });
      return json({ url, reference });
    }

    // Extra storage: one month at a time, in naira, dollars or mobile money, paid plans only
    if (b.action === "addon") {
      if (s.plan === "free" || s.plan_status === "trialing") return json({ error: "Extra storage can be added once you're on a paid plan." }, 400);
      const pricing = await rpc("billing_pricing");
      const ngn = Number(pricing?.addon?.price_ngn) || 7500, gb = Number(pricing?.addon?.gb) || 250;
      const currency = currencyOf(b.currency, pricing);
      const price = convert(ngn, currency, pricing?.rates, pricing?.buffer_pct);
      if (!price) throw new Error("Today's exchange rate isn't saved yet. Please pay in naira.");
      const reference = `JV-${s.id.replace(/-/g, "").slice(0, 8).toUpperCase()}-XS-${Date.now().toString(36).toUpperCase()}`;
      await db("billing_checkouts", { method: "POST", prefer: "return=minimal", body: JSON.stringify({
        reference, studio_id: s.id, user_id: user.id, plan: "storage", cycle: "month", currency, amount: price, credit: 0, bonus_days: 0, auto_renew: false, kind: "addon",
      }) });
      const back = `${APP_URL()}/settings?tab=plan`;
      const chk = await bachs("POST", "/v1/checkout-sessions", {
        customer: { email: user.email, name: String(s.owner_first_name || s.name || "").slice(0, 100) || undefined },
        reference, metadata: { app: "jovita", studio_id: s.id, plan: "storage", gb, reference },
        ...priceFor(currency, price), success_url: `${back}&paid=storage`, cancel_url: back, expires_in_minutes: 60,
      }, `jovita-checkout-${reference}`);
      const url = String(chk?.checkout_url || "");
      if (!url) throw new Error("Bachs didn't return a payment page.");
      await db(`billing_checkouts?reference=eq.${encodeURIComponent(reference)}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ checkout_id: chk.checkout_id || null }) });
      return json({ url, reference });
    }

    if (b.action === "confirm") {
      const since = new Date(Date.now() - 2 * 864e5).toISOString();
      const open = await db(`billing_checkouts?studio_id=eq.${s.id}&status=eq.open&checkout_id=not.is.null&created_at=gt.${since}&order=created_at.desc&limit=10&select=*`);
      let applied = 0;
      for (const c of open) {
        try { if ((await confirmCheckout(c)) === "applied") applied++; }
        catch (e) { console.error("confirm", c.reference, String((e as Error).message)); }
      }
      const [now] = await db(`studios?id=eq.${s.id}&select=plan,plan_status,plan_until&limit=1`);
      return json({ applied, checked: open.length, plan: now?.plan, plan_status: now?.plan_status, plan_until: now?.plan_until });
    }

    const paidPlan = s.billing_provider === "bachs" && s.plan !== "free";
    if (b.action === "cancel") {
      if (!paidPlan) return json({ error: "There's no paid plan to cancel." }, 400);
      if (s.bachs_subscription_id) await bachs("DELETE", `/v1/subscriptions/${encodeURIComponent(s.bachs_subscription_id)}`, { cancel_at_period_end: true, reason: "Cancelled in Jovita settings" });
      await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_next: "free", plan_next_at: s.plan_until, plan_autorenew: false }) });
      return json({ ok: true, at: s.plan_until });
    }
    if (b.action === "resume") {
      if (!paidPlan || !s.plan_next) return json({ ok: true });
      if (s.bachs_subscription_id) return json({ error: "Automatic renewal has been stopped with Bachs. Pay again when your plan ends to keep it." }, 409);
      await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_next: null, plan_next_at: null }) });
      return json({ ok: true });
    }
    if (b.action === "switch") {
      const to = String(b.plan);
      if (!paidPlan || to !== "pro" || s.plan !== "studio") return json({ error: "Only Studio can move down to Pro." }, 400);
      if (s.bachs_subscription_id) await bachs("DELETE", `/v1/subscriptions/${encodeURIComponent(s.bachs_subscription_id)}`, { cancel_at_period_end: true, reason: "Moving to Pro" });
      await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_next: "pro", plan_next_at: s.plan_until, plan_autorenew: false }) });
      return json({ ok: true, at: s.plan_until });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    const m = String((e as Error).message || e);
    console.error(b.action, m);
    if (e instanceof BachsError) return json({ error: e.status === 401 || e.status === 403 ? "Payments are being set up. Please try again later." : `Bachs: ${m}` }, 502);
    return json({ error: m }, 400);
  }
});
