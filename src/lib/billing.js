// Paying Jovita for Pro or Studio with Bachs (update 45). The price maths is shared with the server functions and the
// tests (supabase/functions/_shared/billing.ts), so the app always shows what the server will charge.
import { supabase } from "../supabase";
export { DISPLAY_CURRENCIES, baseNgn, convert, priceIn, roundUp } from "../../supabase/functions/_shared/billing.ts";

// Naira prices, today's saved rates, the buffer, offers, and whether USD can be paid (null when offline / before update 45)
export async function loadPricing() {
  try {
    const { data, error } = await supabase.rpc("billing_pricing");
    if (!error && data?.base?.length) return data;
  } catch { /* offline */ }
  return null;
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
// Off to Bachs' secure payment page. The plan switches on only when Bachs confirms the payment to Jovita's server.
export async function payForPlan(plan, cycle, currency = "NGN", autoRenew = false) {
  const r = await call({ action: "checkout", plan, cycle, currency, auto_renew: autoRenew });
  if (!r?.url) throw new Error("Couldn't open the payment page");
  window.location.assign(r.url);
}
export const cancelPlan = () => call({ action: "cancel" });
export const resumePlan = () => call({ action: "resume" });
export const switchPlan = (plan) => call({ action: "switch", plan });

// The studio's own payments, newest first (row-level security: only their own)
export async function loadPayments() {
  const { data } = await supabase.from("billing_payments").select("id,plan,cycle,kind,amount,currency,status,reference,paid_at,period_end,credit,failure_reason").order("paid_at", { ascending: false }).limit(50);
  return data || [];
}

const SYMBOL = { NGN: "₦", GBP: "£", USD: "$" };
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
export const CURRENCY_LABEL = { NGN: "₦", GBP: "£", USD: "$", EUR: "€", XOF: "CFA" };
