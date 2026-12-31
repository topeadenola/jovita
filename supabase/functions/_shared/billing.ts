// Jovita billing maths, shared by the Bachs functions, the app (src/lib/billing.js) and the tests (node --test tests/).
// Plain functions only: no network, no Deno, no React.
//
// Naira is the base. Other currencies are worked out from the day's saved rate (how many naira one unit costs),
// plus an optional buffer %, then rounded UP to a clean price: $10.77 → $11, £8.40 → £9, 6 120 F CFA → 6 200 F CFA, TSh 20,045 → TSh 20,500.

export type Pricing = {
  base: { plan: string; monthly: number | string; yearly: number | string }[];
  rates: Record<string, number | string>;
  buffer_pct?: number | string;
  usd_enabled?: boolean;
  momo?: string[]; // currencies Bachs takes by mobile money for us today, e.g. ["GHS","TZS","XOF"]
  offers?: { plan: string; percent_off: number }[];
};
export const DISPLAY_CURRENCIES = ["NGN", "GHS", "TZS", "XOF", "GBP", "USD", "EUR"];
// Mobile money: Bachs' name for each country's method. One payment at a time, so these plans never renew by themselves.
export const MOMO: Record<string, string> = { GHS: "MOMO_GHS", TZS: "MOMO_TZS", XOF: "MOMO_XOF" };
type Ways = { usd_enabled?: unknown; momo?: string[] | null } | null | undefined;
// The ways someone can pay, best first: mobile money in their own currency, US dollars by card, then naira
export const waysToPay = (shown: string, p: Ways) => [
  ...(MOMO[shown] && (p?.momo || []).includes(shown) ? [shown] : []),
  ...(p?.usd_enabled ? ["USD"] : []),
  "NGN",
];
export const payIn = (shown: string, p: Ways) => (shown === "NGN" ? "NGN" : waysToPay(shown, p)[0]);
// How Bachs wants an amount written: CFA francs have no cents
export const bachsAmount = (cur: string, v: number) => (cur === "XOF" ? String(Math.round(v)) : Number(v).toFixed(2));
export const RANK: Record<string, number> = { free: 0, pro: 1, studio: 2 };
export const MIN_CHARGE: Record<string, number> = { NGN: 100, USD: 1, GHS: 10, TZS: 1000, XOF: 500 }; // the smallest payment we ask for in each currency
export const CYCLE_DAYS: Record<string, number> = { month: 30, year: 365 };

// A clean price, always rounded up so a rate swing never leaves Jovita short
export function roundUp(cur: string, v: number) {
  if (!Number.isFinite(v)) return NaN;
  const x = Math.round(v * 1e6) / 1e6; // no 11.000000001 → 12
  if (cur === "NGN") return Math.ceil(x);
  if (cur === "XOF") return Math.ceil(x / 100) * 100;
  if (cur === "TZS") return Math.ceil(x / 500) * 500;
  return Math.ceil(x);
}

// Naira to another currency with today's rate. null when there's no rate yet.
export function convert(ngn: number, cur: string, rates: Record<string, number | string> = {}, bufferPct: number | string = 0) {
  if (cur === "NGN") return Math.round(Number(ngn));
  const r = Number(rates?.[cur]);
  if (!(r > 0)) return null;
  const buf = Math.max(0, Number(bufferPct) || 0);
  return roundUp(cur, (Number(ngn) / r) * (1 + buf / 100));
}

// An HQ offer on the naira price, rounded to a tidy ₦100 (as offers always were)
export const offerNgn = (ngn: number, pct: number) => {
  const v = (Number(ngn) * (100 - Number(pct))) / 100;
  return v >= 1000 ? Math.round(v / 100) * 100 : Math.round(v);
};

// The naira price of a plan for a period, with the offer if asked for
export function baseNgn(p: Pricing, plan: string, cycle: string, withOffer = false) {
  const row = (p?.base || []).find((x) => x.plan === plan);
  if (!row) return null;
  const v = Number(cycle === "year" ? row.yearly : row.monthly);
  if (!(v > 0)) return 0;
  const off = withOffer ? (p.offers || []).find((o) => o.plan === plan) : null;
  return off ? offerNgn(v, off.percent_off) : v;
}

// A founding member pays their own price for Pro, paid monthly. Everything else is the normal price. Never more than normal.
export const foundingNgn = (normal: number | null, founding: unknown, plan: string, cycle: string) =>
  normal && plan === "pro" && cycle === "month" && Number(founding) > 0 ? Math.min(normal, Number(founding)) : normal;

// What the pricing page shows: the plan's price in the chosen currency (null if that rate isn't saved yet)
export function priceIn(p: Pricing, plan: string, cycle: string, cur: string, withOffer = false) {
  const ngn = baseNgn(p, plan, cycle, withOffer);
  if (ngn === null) return null;
  if (ngn === 0) return 0;
  return convert(ngn, cur, p.rates, p.buffer_pct);
}

// Unused days of the current paid period, worth this many naira (rounded down, never negative)
export function creditFor(o: { paidNgn: number; periodStart: string | Date; periodEnd: string | Date; now?: Date }) {
  const start = new Date(o.periodStart).getTime(), end = new Date(o.periodEnd).getTime(), now = (o.now || new Date()).getTime();
  if (!(end > start) || !(o.paidNgn > 0) || now >= end) return 0;
  const left = Math.min(end - now, end - start);
  return Math.max(0, Math.floor((Number(o.paidNgn) * left) / (end - start)));
}
// The upgrade price less that credit, never below Bachs' minimum
export const afterCredit = (price: number, credit: number, cur = "NGN") => Math.max(MIN_CHARGE[cur] || 1, Math.round((Number(price) - Number(credit)) * 100) / 100);
// The same credit as extra days on the new plan (USD auto-renew can't take money off: the subscription keeps its first price)
export const bonusDays = (creditNgn: number, newPriceNgn: number, cycle: string) =>
  newPriceNgn > 0 && creditNgn > 0 ? Math.floor(creditNgn / (newPriceNgn / (CYCLE_DAYS[cycle] || 30))) : 0;

// new: first paid plan (or after Free / a trial / a gift). renewal: same plan again. upgrade: a bigger plan mid-period.
// A smaller plan while paid isn't a checkout: it's switched at the next payment.
export function kindOf(current: { plan: string; paid: boolean }, plan: string) {
  if (!current.paid || current.plan === "free") return "new";
  if (current.plan === plan) return "renewal";
  return RANK[plan] > RANK[current.plan] ? "upgrade" : "downgrade";
}

// Bachs webhooks: X-Bachs-Signature-V2 = "t=<unix seconds>,v1=<hex>[,v1=<hex>]" (more than one v1 while a secret rotates).
// The signed text is "<t>.<raw body>", HMAC-SHA256 with the endpoint's signing secret, hex.
export function parseSignature(header: string | null) {
  const out = { t: 0, v1: [] as string[] };
  for (const part of String(header || "").split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") out.t = Number(v) || 0;
    if (k === "v1" && /^[0-9a-f]+$/i.test(v)) out.v1.push(v.toLowerCase());
  }
  return out;
}
export const freshEnough = (t: number, nowMs = Date.now(), toleranceSec = 300) => t > 0 && Math.abs(nowMs / 1000 - t) <= toleranceSec;
export const signedText = (t: number, raw: string) => `${t}.${raw}`;
export function sameHex(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// A Bachs collection counts as paid on these (their fulfilment rule); anything else is not money in
export const PAID = ["SUCCEEDED", "ACCEPTED", "OVERPAID"];
export const isPaid = (status: unknown) => PAID.includes(String(status || "").toUpperCase());

// Reminder stage for a plan paid each period: 7 (a week to go), 1 (the last day), 0 (ended, in grace), -1 (grace over), or null
export function reminderStage(planUntil: string | Date, graceDays: number, now = new Date()) {
  const end = new Date(planUntil).getTime();
  if (!Number.isFinite(end)) return null;
  const ms = end - now.getTime();
  if (ms > 7 * 864e5) return null;
  if (ms > 864e5) return 7;
  if (ms > 0) return 1;
  return now.getTime() < end + graceDays * 864e5 ? 0 : -1;
}

// Our reference for one checkout: JV-<first 8 of the studio id>-<plan initial><m|y>-<time>
export const newReference = (studioId: string, plan: string, cycle: string, now = Date.now()) =>
  `JV-${String(studioId).replace(/-/g, "").slice(0, 8).toUpperCase()}-${plan[0].toUpperCase()}${cycle[0].toUpperCase()}-${now.toString(36).toUpperCase()}`;
