// Billing tests (update 45). Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  afterCredit, baseNgn, bonusDays, convert, creditFor, bachsAmount, foundingNgn, freshEnough, isPaid, kindOf, newReference, offerNgn, parseSignature, payIn,
  priceIn, reminderStage, roundUp, sameHex, signedText, waysToPay,
} from "../supabase/functions/_shared/billing.ts";

const pricing = {
  base: [{ plan: "free", monthly: 0, yearly: 0 }, { plan: "pro", monthly: 15000, yearly: 171000 }, { plan: "studio", monthly: "30000.00", yearly: "342000.00" }],
  rates: { USD: 1392.5, GBP: 1785.7, EUR: 1550, XOF: 2.45 },
  buffer_pct: 0,
  offers: [],
};

test("your prices: Pro ₦15,000 / ₦171,000, Studio ₦30,000 / ₦342,000 (yearly saves 5%)", () => {
  assert.equal(baseNgn(pricing, "pro", "month"), 15000);
  assert.equal(baseNgn(pricing, "pro", "year"), 171000);
  assert.equal(baseNgn(pricing, "studio", "month"), 30000);
  assert.equal(baseNgn(pricing, "studio", "year"), 342000);
  assert.equal(171000, 15000 * 12 * 0.95);
  assert.equal(342000, 30000 * 12 * 0.95);
  assert.equal(baseNgn(pricing, "free", "month"), 0);
  assert.equal(baseNgn(pricing, "nope", "month"), null);
});

test("rounding up to a clean price: $10.77 → $11, £8.40 → £9, CFA to the next 100", () => {
  assert.equal(roundUp("USD", 10.77), 11);
  assert.equal(roundUp("GBP", 8.4), 9);
  assert.equal(roundUp("EUR", 11), 11, "a whole number stays");
  assert.equal(roundUp("USD", 11.0000000001), 11, "no float noise pushing it up");
  assert.equal(roundUp("XOF", 6120), 6200);
  assert.equal(roundUp("XOF", 6100), 6100);
});

test("naira to £ / $ / € / CFA with today's rate, plus the buffer", () => {
  assert.equal(convert(15000, "USD", pricing.rates), 11); // 15000 / 1392.5 = 10.77
  assert.equal(convert(15000, "GBP", pricing.rates), 9); // 8.40
  assert.equal(convert(15000, "EUR", pricing.rates), 10); // 9.68
  assert.equal(convert(15000, "XOF", pricing.rates), 6200); // 6122.4
  assert.equal(convert(15000, "NGN", pricing.rates), 15000);
  assert.equal(convert(15000, "USD", pricing.rates, 5), 12); // 11.31 with 5% → 12
  assert.equal(convert(15000, "USD", {}), null, "no saved rate: no price (the page falls back to naira)");
  assert.equal(priceIn(pricing, "studio", "year", "USD"), 246); // 342000 / 1392.5 = 245.6
  assert.equal(priceIn(pricing, "free", "month", "USD"), 0);
});

test("HQ offers apply to the naira price, rounded to ₦100", () => {
  assert.equal(offerNgn(15000, 20), 12000);
  assert.equal(offerNgn(19500, 15), 16600);
  const withOffer = { ...pricing, offers: [{ plan: "pro", percent_off: 20 }] };
  assert.equal(baseNgn(withOffer, "pro", "month", true), 12000);
  assert.equal(baseNgn(withOffer, "pro", "month", false), 15000);
  assert.equal(baseNgn(withOffer, "studio", "month", true), 30000);
});

test("upgrades: credit for unused days, never below Bachs' minimum", () => {
  const start = new Date("2026-12-01T00:00:00Z"), end = new Date("2026-12-31T00:00:00Z");
  assert.equal(creditFor({ paidNgn: 15000, periodStart: start, periodEnd: end, now: new Date("2026-12-16T00:00:00Z") }), 7500);
  assert.equal(creditFor({ paidNgn: 15000, periodStart: start, periodEnd: end, now: end }), 0);
  assert.equal(creditFor({ paidNgn: 15000, periodStart: start, periodEnd: end, now: new Date("2026-11-01") }), 15000, "never more than they paid");
  assert.equal(afterCredit(30000, 7500), 22500);
  assert.equal(afterCredit(30000, 40000), 100, "₦100 is Bachs' smallest naira payment");
  assert.equal(afterCredit(23, 30, "USD"), 1);
  assert.equal(bonusDays(7500, 30000, "month"), 7, "USD auto-renew: the credit becomes extra days");
  assert.equal(bonusDays(0, 30000, "month"), 0);
});

test("what kind of payment it is", () => {
  assert.equal(kindOf({ plan: "free", paid: false }, "pro"), "new");
  assert.equal(kindOf({ plan: "pro", paid: false }, "studio"), "new", "a gift or trial isn't a paid period");
  assert.equal(kindOf({ plan: "pro", paid: true }, "pro"), "renewal");
  assert.equal(kindOf({ plan: "pro", paid: true }, "studio"), "upgrade");
  assert.equal(kindOf({ plan: "studio", paid: true }, "pro"), "downgrade");
});

test("webhook signature: HMAC-SHA256 of \"t.raw body\", hex, fresh within 5 minutes", () => {
  const secret = "whsec_test_123", raw = '{"id":"evt_1","type":"collection.succeeded","data":{"amount":"15000.00"}}';
  const t = 1797600000;
  const good = createHmac("sha256", secret).update(signedText(t, raw)).digest("hex");
  const header = `t=${t},v1=deadbeef,v1=${good}`;
  const sig = parseSignature(header);
  assert.equal(sig.t, t);
  assert.equal(sig.v1.length, 2, "two v1 values while a secret rotates");
  const mine = createHmac("sha256", secret).update(signedText(sig.t, raw)).digest("hex");
  assert.ok(sig.v1.some((v) => sameHex(mine, v)), "the right secret matches");
  const tampered = createHmac("sha256", secret).update(signedText(sig.t, raw.replace("15000", "1"))).digest("hex");
  assert.ok(!sig.v1.some((v) => sameHex(tampered, v)), "a changed body doesn't match");
  const wrongKey = createHmac("sha256", "someone-else").update(signedText(sig.t, raw)).digest("hex");
  assert.ok(!sig.v1.some((v) => sameHex(wrongKey, v)), "the wrong secret doesn't match");
  assert.ok(freshEnough(t, t * 1000 + 120000));
  assert.ok(!freshEnough(t, t * 1000 + 301000), "older than 5 minutes is refused (replays)");
  assert.deepEqual(parseSignature(null), { t: 0, v1: [] });
  assert.deepEqual(parseSignature("t=abc,v1=not-hex"), { t: 0, v1: [] });
});

test("only real money counts as paid", () => {
  for (const s of ["SUCCEEDED", "accepted", "OVERPAID"]) assert.ok(isPaid(s), s);
  for (const s of ["FAILED", "EXPIRED", "UNDERPAID", "incomplete", "", undefined]) assert.ok(!isPaid(s), String(s));
});

test("renewal reminders: 7 days, 1 day, 3 days' grace, then Free", () => {
  const end = new Date("2026-12-31T12:00:00Z");
  const at = (iso) => reminderStage(end, 3, new Date(iso));
  assert.equal(at("2026-12-20T12:00:00Z"), null, "11 days out: nothing yet");
  assert.equal(at("2026-12-24T12:00:01Z"), 7);
  assert.equal(at("2026-12-30T11:00:00Z"), 7, "just over a day left: still the week reminder");
  assert.equal(at("2026-12-30T12:00:00Z"), 1, "24 hours or less: the last-day reminder");
  assert.equal(at("2026-12-30T13:00:00Z"), 1);
  assert.equal(at("2027-01-01T12:00:00Z"), 0, "ended: in grace");
  assert.equal(at("2027-01-03T11:00:00Z"), 0);
  assert.equal(at("2027-01-03T13:00:00Z"), -1, "grace over: back to Free");
});

test("our payment references are unique, short and recognisable", () => {
  const a = newReference("4f3c2a10-1111-2222-3333-444455556666", "studio", "year", 1797600000000);
  assert.match(a, /^JV-4F3C2A10-SY-[0-9A-Z]+$/);
  assert.ok(a.length <= 128, "Bachs allows up to 128 characters");
  assert.notEqual(a, newReference("4f3c2a10-1111-2222-3333-444455556666", "studio", "year", 1797600000001));
});

test("founding members pay ₦10,000 for Pro monthly only, and never more than the normal price", () => {
  assert.equal(foundingNgn(15000, "10000.00", "pro", "month"), 10000);
  assert.equal(foundingNgn(171000, 10000, "pro", "year"), 171000);
  assert.equal(foundingNgn(30000, 10000, "studio", "month"), 30000);
  assert.equal(foundingNgn(15000, null, "pro", "month"), 15000);
  assert.equal(foundingNgn(9000, 10000, "pro", "month"), 9000);
});

test("naira is paid in naira, everything else in dollars once Bachs allows it", () => {
  const all = { usd_enabled: true, momo: ["GHS", "TZS", "XOF"] }, momo = { usd_enabled: false, momo: ["GHS", "TZS", "XOF"] };
  assert.equal(payIn("NGN", all), "NGN");
  assert.equal(payIn("GHS", momo), "GHS");
  assert.equal(payIn("GHS", { usd_enabled: true, momo: [] }), "USD", "mobile money off: dollars");
  assert.equal(payIn("GHS", {}), "NGN");
  assert.equal(payIn("GBP", momo), "NGN");
  assert.deepEqual(waysToPay("XOF", all), ["XOF", "USD", "NGN"]);
  assert.deepEqual(waysToPay("USD", all), ["USD", "NGN"]);
  assert.equal(bachsAmount("XOF", 4500), "4500");
  assert.equal(bachsAmount("GHS", 86), "86.00");
  const r = { GHS: 116.27906976744185, TZS: 0.4988747879158558, XOF: 2.2231460629194797 };
  assert.deepEqual(["GHS", "TZS", "XOF"].map((c) => [convert(10000, c, r), convert(15000, c, r)]), [[86, 129], [20500, 30500], [4500, 6800]]);
  for (const c of ["USD", "GBP", "EUR", "XOF"]) { assert.equal(payIn(c, { usd_enabled: true }), "USD"); assert.equal(payIn(c, { usd_enabled: false }), "NGN"); }
  assert.equal(convert(7500, "USD", pricing.rates, 0), 6);
});
