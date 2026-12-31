// Billing, once a day (update 45; pg_cron at 06:15 UTC = 07:15 Lagos). Safe to run again: everything is once-only.
//
//   1. Exchange rates: NGN rates for GBP, USD, EUR, XOF (CFA), GHS and TZS from a free rate service, saved for today.
//      If both services fail, nothing is saved and yesterday's rates stay in use.
//   2. Which ways to pay Bachs really allows us today: US dollar cards, and mobile money in GHS, TZS and XOF.
//      It asks for a one-minute checkout with only that method, which Bachs refuses if it isn't switched on. Nobody sees it.
//   3. Naira plans (paid each period): a pay-link email 7 days and 1 day before the end date, one when it ends
//      (3 days' grace), and one when the grace is over and the studio goes back to Free. Nothing is ever deleted.
//      USD plans that renew automatically don't get pay links; if their renewal fails they get the same grace.
//
// Secrets: BACHS_SECRET_KEY, RESEND_API_KEY (or BREVO_API_KEY). Provided: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// Deploy with verify_jwt off (pg_cron calls it): supabase functions deploy billing-daily --no-verify-jwt

import { APP_URL, BachsError, PLAN_NAME, bachs, bachsMode, db, emailShell, fmtDate, fmtMoney, ownerEmail, para, rpc, sendMail } from "../_shared/bachs.ts";
import { MOMO, type Pricing, baseNgn, convert, foundingNgn, reminderStage, waysToPay } from "../_shared/billing.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const WANT = ["GBP", "USD", "EUR", "XOF", "GHS", "TZS"];
const lagosDay = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // Lagos is UTC+1 all year

// Rates as "naira per one unit". Two free services, no key needed; the first that answers wins.
async function fetchRates(): Promise<{ rates: Record<string, number>; source: string } | null> {
  const tries: [string, (j: any) => Record<string, number> | null][] = [
    ["https://open.er-api.com/v6/latest/NGN", (j) => (j?.result === "success" ? j.rates : null)],
    ["https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/ngn.json", (j) => (j?.ngn ? Object.fromEntries(Object.entries(j.ngn).map(([k, v]) => [k.toUpperCase(), Number(v)])) : null)],
  ];
  for (const [url, pick] of tries) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) continue;
      const per = pick(await r.json()); // units of each currency for ONE naira
      if (!per) continue;
      const out: Record<string, number> = {};
      for (const c of WANT) { const v = Number(per[c]); if (v > 0) out[c] = Math.round((1 / v) * 1e6) / 1e6; }
      if (Object.keys(out).length === WANT.length) return { rates: out, source: new URL(url).hostname };
    } catch { /* try the next one */ }
  }
  return null;
}

// Can Bachs charge this today? true or false, or null when Bachs didn't answer (then yesterday's answer stays).
async function canCharge(method: string, currency: string, amount: string): Promise<boolean | null> {
  if (!env("BACHS_SECRET_KEY")) return null;
  try {
    const c = await bachs("POST", "/v1/checkout-sessions", { pricing: { currency, amount }, payment_method_types: [method], reference: `check-${method}-${Date.now()}`, success_url: APP_URL(), cancel_url: APP_URL(), expires_in_minutes: 1 });
    return !!c?.checkout_url;
  } catch (e) {
    const s = e instanceof BachsError ? e.status : 0;
    console.log("can't charge", method, s, String((e as Error).message));
    return s === 400 || s === 403 || s === 422 ? false : null;
  }
}

async function claim(studioId: string, until: string, stage: number) {
  const r = await db("plan_reminders?on_conflict=studio_id,until,stage", { method: "POST", prefer: "resolution=ignore-duplicates,return=representation", body: JSON.stringify({ studio_id: studioId, until, stage }) });
  return Array.isArray(r) && r.length > 0;
}

function reminderEmail(o: { first: string; plan: string; next: string; cycle: string; stage: number; until: string; graceEnd: Date; price: number; cur: string }) {
  const plan = PLAN_NAME[o.plan], next = PLAN_NAME[o.next] || plan;
  const pay = { href: `${APP_URL()}/settings?tab=plan&renew=1`, text: `Pay ${fmtMoney(o.price, o.cur)} to keep ${next}` };
  if (o.stage === 7) return { subject: `Your Jovita ${plan} ends on ${fmtDate(o.until)}`, html: emailShell({ eyebrow: "Renewal reminder", title: `Hi ${o.first}, a week left on ${plan}`,
    body: para(`Your ${plan} plan is paid until <b>${fmtDate(o.until)}</b>. Nothing is charged automatically: pay when you're ready to keep it going.`) + para(`${next}, ${o.cycle === "year" ? "one year" : "one month"}: <b>${fmtMoney(o.price, o.cur)}</b>. Your new period starts when the current one ends, so you lose nothing by paying early.`), button: pay }) };
  if (o.stage === 1) return { subject: `Last day of your Jovita ${plan}`, html: emailShell({ eyebrow: "Renewal reminder", title: `Hi ${o.first}, your ${plan} ends tomorrow`,
    body: para(`Your ${plan} plan ends on <b>${fmtDate(o.until)}</b>. Pay now to keep your logo on client pages, Ask Jovita and your storage.`), button: pay }) };
  if (o.stage === 0) return { subject: `Your Jovita ${plan} has ended: 3 days to renew`, html: emailShell({ eyebrow: "Plan ended", title: `Hi ${o.first}, you've got until ${fmtDate(o.graceEnd)}`,
    body: para(`Your ${plan} plan ended, but we've kept everything on for a few more days. Pay by <b>${fmtDate(o.graceEnd)}</b> and nothing changes.`), button: pay }) };
  return { subject: `Your studio is on Jovita Free now`, html: emailShell({ eyebrow: "Back to Free", title: `Hi ${o.first}, you're on Free now`,
    body: para(`Your ${plan} plan wasn't renewed, so your studio moved to Free. <b>All your clients, photos and work are safe.</b> Nothing has been deleted.`) + para(`Upgrade again any time and everything comes straight back.`),
    button: { href: `${APP_URL()}/settings?tab=plan`, text: "See plans" } }) };
}

Deno.serve(async () => {
  const out: Record<string, unknown> = { mode: bachsMode() };
  // 1. Rates
  const got = await fetchRates();
  if (got) {
    const day = lagosDay();
    await db("exchange_rates?on_conflict=day,currency", { method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify(WANT.map((c) => ({ day, currency: c, ngn_per_unit: got.rates[c], source: got.source, fetched_at: new Date().toISOString() }))) });
    out.rates = got.rates;
  } else out.rates = "kept yesterday's (rate services didn't answer)";
  // 2. Ways to pay
  const usd = await canCharge("USD_CARD", "USD", "10.00");
  const [was] = await db("billing_settings?id=eq.1&select=momo");
  const momo: string[] = [];
  for (const [cur, amount] of [["GHS", "100.00"], ["TZS", "20000.00"], ["XOF", "5000"]]) if ((await canCharge(MOMO[cur], cur, amount)) ?? (was?.momo || []).includes(cur)) momo.push(cur);
  await db("billing_settings?id=eq.1", { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ bachs_mode: bachsMode(), momo, ...(usd === null ? {} : { usd_enabled: usd, usd_checked_at: new Date().toISOString() }), updated_at: new Date().toISOString() }) });
  out.usd_enabled = usd; out.momo = momo;
  // 3. Reminders, grace, and back to Free
  const [settings] = await db("billing_settings?id=eq.1&select=grace_days");
  const grace = Number(settings?.grace_days ?? 3);
  const pricing: Pricing = await rpc("billing_pricing");
  const soon = new Date(Date.now() + 8 * 864e5).toISOString();
  const studios = await db(`studios?billing_provider=eq.bachs&plan=neq.free&plan_until=lte.${soon}&select=id,owner_id,owner_first_name,plan,plan_cycle,plan_until,plan_status,plan_autorenew,plan_next,suspended`);
  let sent = 0, ended = 0;
  for (const s of studios) {
    if (s.suspended || !s.plan_until) continue;
    const stage = reminderStage(s.plan_until, grace);
    if (stage === null) continue;
    const cancelled = s.plan_next === "free";
    // Pay links only for plans paid each period, not cancelled ones; auto-renewing USD plans only hear about grace and Free
    if ((stage === 7 || stage === 1) && (s.plan_autorenew || cancelled)) continue;
    if (stage === 0 && s.plan_status !== "past_due") await db(`studios?id=eq.${s.id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan_status: "past_due" }) });
    if (stage === -1) {
      await db(`studios?id=eq.${s.id}&plan=neq.free`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ plan: "free", plan_status: "active", plan_until: null, plan_autorenew: false, plan_next: null, plan_next_at: null, bachs_subscription_id: null }) });
      await db("events", { method: "POST", prefer: "return=minimal", body: JSON.stringify({ studio_id: s.id, kind: "plan_ended", meta: { plan: s.plan, provider: "bachs" } }) });
      ended++;
    }
    if (cancelled && stage === 0) continue; // they chose to stop: no "3 days to renew" nudge
    if (!(await claim(s.id, s.plan_until, 200 + (stage === -1 ? 99 : stage)))) continue; // 207, 201, 200, 299: once each
    const to = await ownerEmail(s.owner_id);
    if (!to) continue;
    const next = s.plan_next && s.plan_next !== "free" ? s.plan_next : s.plan;
    const cycle = s.plan_cycle || "month";
    const founding = next === "pro" && cycle === "month" ? await rpc("founding_price", { p_studio: s.id }).catch(() => null) : null;
    // The price in the currency they last paid
    const ngn = Number(foundingNgn(baseNgn(pricing, next, cycle, false), founding, next, cycle) || 0);
    const [last] = await db(`billing_payments?studio_id=eq.${s.id}&status=eq.paid&plan=neq.storage&order=paid_at.desc&limit=1&select=currency`);
    const cur = last && waysToPay(last.currency, pricing).includes(last.currency) ? last.currency : "NGN";
    const local = cur === "NGN" ? null : convert(ngn, cur, pricing.rates, pricing.buffer_pct);
    const m = reminderEmail({ first: String(s.owner_first_name || "there").split(" ")[0], plan: s.plan, next, cycle, stage, until: s.plan_until,
      graceEnd: new Date(new Date(s.plan_until).getTime() + grace * 864e5), price: local || ngn, cur: local ? cur : "NGN" });
    try { await sendMail(to, s.owner_first_name, m.subject, m.html); sent++; } catch (e) { console.error("billing reminder", s.id, String((e as Error).message)); }
  }
  return json({ ok: true, ...out, checked: studios.length, sent, ended });
});
