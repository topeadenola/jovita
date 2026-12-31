// Paying Jovita for Pro or Studio with Bachs (update 45). The price maths is shared with the server functions and the
// tests (supabase/functions/_shared/billing.ts), so the app always shows what the server will charge.
import { supabase } from "../supabase";
import { guessCountry } from "./i18n";
export { DISPLAY_CURRENCIES, MOMO, baseNgn, convert, foundingNgn, payIn, priceIn, roundUp, waysToPay } from "../../supabase/functions/_shared/billing.ts";

// Naira prices, today's saved rates, the buffer, offers, and whether USD can be paid (null when offline / before update 45)
export async function loadPricing() {
  try {
    const { data, error } = await supabase.rpc("billing_pricing");
    if (!error && data?.base?.length) return data;
  } catch { /* offline */ }
  return null;
}

// Founding members (update 52): { price, paid } for this studio, or null. The code is checked by the database.
export async function loadFounding() {
  try { const { data, error } = await supabase.rpc("my_founding"); if (!error && Number(data?.price) > 0) return data; } catch { /* offline */ }
  return null;
}
export async function claimFounding(code) {
  const { data, error } = await supabase.rpc("claim_founding", { p_code: code });
  if (error) throw error;
  return data || { ok: false, reason: "wrong" };
}

// Run the payment function in London, next to Jovita's database. Left to choose, it can start far away (Mumbai, the US)
// and every database call then crosses the world: 8-15 seconds instead of under one. The region goes in the address
// (?forceFunctionRegion=eu-west-2), not an x-region header, which the function's CORS rules don't allow.
async function call(body) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Please sign in again.");
  let r;
  try {
    r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/bachs-checkout?forceFunctionRegion=eu-west-2`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
  } catch { throw new Error("The payment service didn't answer. Check your connection and try again."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.error) throw new Error(data?.error || `Payment service error ${r.status}`);
  return data;
}
// What they'd pay now: { amount, currency, credit, bonus_days, kind, usd_enabled }
export const quotePlan = (plan, cycle, currency = "NGN", autoRenew = false) => call({ action: "quote", plan, cycle, currency, auto_renew: autoRenew });
// Bachs' overlay: their secure checkout in a pop-up over Jovita (https://docs.bachs.io/guides/checkout/overlay-checkout).
// No key in the browser: the checkout_url from the server says which account and environment it's for.
let bachsScript = null;
function loadBachs() {
  if (window.Bachs?.Checkout) return Promise.resolve(window.Bachs);
  if (!bachsScript) bachsScript = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://checkout.bachs.io/bachs.js";
    s.async = true;
    s.onload = () => (window.Bachs?.Checkout ? res(window.Bachs) : rej(new Error("no Bachs")));
    s.onerror = () => { bachsScript = null; rej(new Error("no Bachs")); };
    document.head.appendChild(s);
    setTimeout(() => rej(new Error("slow")), 10000);
  });
  return bachsScript;
}

// Pay for a plan in Bachs' pop-up. on.completed: Bachs says it's paid (the plan still only switches on when Bachs
// confirms it to Jovita's server). on.closed: they closed it without paying. If the pop-up can't load, the full Bachs
// page opens instead, as before.
// The plan switches on only when Bachs itself confirms the payment to Jovita's server (bachs-webhook, or confirmPayment
// asking Bachs directly), never on this page's word alone.
export async function payForPlan(plan, cycle, currency = "NGN", autoRenew = false, on = {}) {
  return openCheckout(await call({ action: "checkout", plan, cycle, currency, auto_renew: autoRenew }), on);
}
// One month of extra storage (250 GB for ₦7,500, or the same in dollars or by mobile money), paid in Bachs' pop-up like the plans
export const payForStorage = async (currency = "NGN", on = {}) => openCheckout(await call({ action: "addon", currency }), on);

async function openCheckout(r, on) {
  if (!r?.url) throw new Error("Couldn't open the payment page");
  let Bachs;
  try { Bachs = await loadBachs(); } catch { window.location.assign(r.url); return "page"; }
  let done = false;
  try {
    Bachs.Initialize({ onEvent: () => {} });
    const opened = Bachs.Checkout.open({
      checkoutUrl: r.url,
      options: { showCloseButton: true, autoCloseOnComplete: true },
      onEvent: (e) => {
        const t = e?.type || "";
        if (t === "checkout.completed" && !done) { done = true; on.completed?.(); }
        else if ((t === "checkout.closed" || t === "checkout.expired") && !done) { done = true; on.closed?.(t); }
        else if (t === "checkout.error" && !done) { done = true; try { Bachs.Checkout.close(); } catch { /* already shut */ } window.location.assign(r.url); }
      },
    });
    // open() rejects if the pop-up can't start (e.g. a payment address it doesn't accept): use the full page then
    opened?.catch?.(() => { if (!done) { done = true; window.location.assign(r.url); } });
  } catch { window.location.assign(r.url); return "page"; }
  return "popup";
}
// Ask Bachs directly whether this studio's recent checkouts were paid; any that were switch the plan on now.
// → { applied, plan, plan_status, plan_until }. Safe to call any time (each payment is applied once).
export const confirmPayment = () => call({ action: "confirm" });
// After paying: ask Bachs until the payment is confirmed (or the webhook has switched the plan), up to about 30 seconds
export async function confirmUntilPaid(tries = 10) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await confirmPayment();
      if (r?.applied > 0 || (i > 0 && r?.checked === 0)) return r; // switched now, or nothing open left (the webhook did it)
    } catch { /* try again */ }
    await new Promise((res) => setTimeout(res, 3000));
  }
  return null;
}
export const cancelPlan = () => call({ action: "cancel" });
export const resumePlan = () => call({ action: "resume" });
export const switchPlan = (plan) => call({ action: "switch", plan });

// The studio's own payments, newest first (row-level security: only their own)
export async function loadPayments() {
  const { data } = await supabase.from("billing_payments").select("id,plan,cycle,kind,amount,currency,status,reference,paid_at,period_end,credit,failure_reason").order("paid_at", { ascending: false }).limit(50);
  return data || [];
}

const SYMBOL = { NGN: "₦", GBP: "£", USD: "$", GHS: "GH₵", TZS: "TSh " };
// "₦15,000", "$11", "£9", "11 €", "6 200 F CFA"
export function fmtPrice(v, cur) {
  const n = Number(v);
  const group = (sep) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const cents = Math.abs(n - Math.round(n)) > 0.004 && cur !== "NGN" && cur !== "XOF";
  if (cents) return SYMBOL[cur] ? SYMBOL[cur] + n.toFixed(2) : n.toFixed(2) + (cur === "EUR" ? " €" : " " + cur);
  if (SYMBOL[cur]) return SYMBOL[cur] + group(",");
  if (cur === "EUR") return group(" ") + " €";
  if (cur === "XOF") return group(" ") + " F CFA";
  return group(",") + " " + cur;
}
// The mobile money currency for where someone is (from their time zone), or null. Only used to pick a starting currency.
export const momoHere = () => ({ GH: "GHS", TZ: "TZS", CI: "XOF" })[guessCountry()] || null;
export const CURRENCY_LABEL = { NGN: "₦", GBP: "£", USD: "$", EUR: "€", XOF: "CFA", GHS: "GH₵", TZS: "TSh" };
