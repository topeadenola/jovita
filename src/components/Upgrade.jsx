import { Link } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useData } from "../lib/data";
import { PLANS, TRIAL_DAYS, YEARLY_OFF, daysLeft, rank, requestUpgrade, startTrial, waitForPaidPlan } from "../lib/plan";
import { CURRENCY_LABEL, DISPLAY_CURRENCIES, MOMO, baseNgn, cancelPlan, claimFounding, confirmPayment, confirmUntilPaid, convert, fmtPrice, foundingNgn, loadFounding, loadPayments, loadPricing, momoHere, payForPlan, payIn, payForStorage, priceIn, quotePlan, resumePlan, roundUp, switchPlan, waysToPay } from "../lib/billing";
import { money } from "../lib/format";
import { locale, tx, txn } from "../lib/i18n";
import { supabase } from "../supabase";
import { CloseBtn, Modal, useToast } from "./ui";
import Icon from "./Icon";

const NAME = { free: "Free", pro: "Pro", studio: "Studio" };
const longDate = (iso) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });

// Top-left of the app, under the studio name
export function PlanBadge({ plan, onOpen }) {
  if (!plan) return null;
  const trial = plan.status === "trialing";
  if (plan.plan !== "free" && !trial) {
    return <button type="button" className="plan-tag" onClick={onOpen} title={tx("Manage your plan")}><Icon name="star" />{tx("{plan} plan", { plan: tx(NAME[plan.plan]) })}</button>;
  }
  const left = daysLeft(plan.trial_ends_at);
  return (
    <button type="button" className={`plan-badge ${trial ? "is-trial" : ""}`} onClick={onOpen}>
      <span className="pb-plan">{trial ? tx("Pro trial") : tx("Free plan")}</span>
      <span className="pb-cta"><Icon name="star" />{trial ? txn(left, "{n} day left", "{n} days left") : plan.trial_used ? tx("Upgrade") : tx("Try Pro free")}</span>
    </button>
  );
}

// The three plans side by side, used in the sheet and in Settings.
// Prices are in naira (the base) and shown in £ / $ / € / CFA with today's saved rate, rounded up to a clean price.
// Bachs takes the payment in naira, by mobile money (GH₵, TSh, CFA), or in US dollars once that's switched on for us, and the
// plan only switches on when Bachs confirms the payment to Jovita's server (bachs-webhook).
// ask: { plan, cycle, n } opens the payment step straight away (Pay now, a link from the website, or a reminder email)
export function PlanCards({ plan, onPlan, compact, ask }) {
  const { studio, reload } = useData();
  const toast = useToast();
  const [pricing, setPricing] = useState(null);
  const [busy, setBusy] = useState("");
  const [asked, setAsked] = useState("");
  const [pick, setPick] = useState(ask?.plan || null); // plan key being confirmed
  const [cycle, setCycle] = useState(ask?.cycle || studio.plan_cycle || "month");
  const [cur, setCur] = useState(() => { const h = studio.home_currency || "NGN"; return h === "NGN" || h === "USD" ? momoHere() || h : DISPLAY_CURRENCIES.includes(h) ? h : "NGN"; });
  const chosen = useRef(false); // they picked a currency themselves
  // Paying again: start with the currency they paid in last time
  useEffect(() => { loadPayments().then((l) => { const last = l.find((x) => x.status === "paid" && x.plan !== "storage"); if (last && !chosen.current && DISPLAY_CURRENCIES.includes(last.currency)) setCur(last.currency); }).catch(() => {}); }, []);
  const [pay, setPay] = useState("NGN"); // the currency Bachs charges
  const [auto, setAuto] = useState(false); // USD only: renew automatically
  const [quote, setQuote] = useState(null); // { amount, currency, credit, bonus_days, kind } from the server, or { error }
  const [founding, setFounding] = useState(null); // { price } once they've used the founding member code
  const [code, setCode] = useState(null); // null: closed; text: the box is open
  const [codeErr, setCodeErr] = useState("");
  useEffect(() => { loadPricing().then(setPricing); loadFounding().then(setFounding); }, []);
  useEffect(() => { if (ask?.plan) { setPick(ask.plan); if (ask.cycle) setCycle(ask.cycle); } }, [ask?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const trial = plan.status === "trialing";
  const canTrial = plan.plan === "free" && !plan.trial_used;
  const mine = trial ? 0 : rank(plan.plan); // during a trial you're really on Free
  const subscribed = studio.billing_provider === "bachs" && plan.plan !== "free" && !trial;
  const next = subscribed && studio.plan_next && studio.plan_next !== plan.plan ? studio.plan_next : null;
  const renewDate = plan.until ? longDate(plan.until) : "";
  const show = pricing && (cur === "NGN" || Number(pricing.rates?.[cur]) > 0) ? cur : "NGN"; // no rate saved yet: naira
  // Naira prices are paid in naira, GH₵ / TSh / CFA by mobile money, the rest in dollars where we can. They can still switch by hand.
  const ways = waysToPay(show, pricing);
  useEffect(() => { setPay(payIn(show, pricing)); setAuto(false); }, [show, pricing]);

  const amount = (key, cyc = cycle) => {
    if (!pricing) return null;
    const offer = (pricing.offers || []).find((o) => o.plan === key);
    const v = priceIn(pricing, key, cyc, show, !!offer);
    if (!v) return null;
    if (founding && key === "pro" && cyc === "month") {
      const mine = foundingNgn(baseNgn(pricing, key, cyc, !!offer), founding.price, key, cyc);
      return { value: convert(mine, show, pricing.rates, pricing.buffer_pct), currency: show, founding: true, full: priceIn(pricing, key, cyc, show, false) };
    }
    return { value: v, currency: show, offer, full: priceIn(pricing, key, cyc, show, false) };
  };

  // The server's price for this exact payment (credit for unused days included)
  const pickIsPay = pick && pick !== "free" && !(subscribed && rank(pick) < mine);
  useEffect(() => {
    if (!pickIsPay) { setQuote(null); return; }
    // Not on a paid plan yet: the price is just the plan's price (same maths as the server), so show it straight away.
    // Only paid plans need the server, to work out the credit for unused days.
    if (!subscribed && pricing) {
      const ngn = foundingNgn(baseNgn(pricing, pick, cycle, true), founding?.price, pick, cycle);
      const v = convert(ngn, pay, pricing.rates, pricing.buffer_pct);
      setQuote(v ? { amount: v, currency: pay, credit: 0, bonus_days: 0, kind: "new" } : { error: tx("Today's exchange rate isn't saved yet. Please pay in naira.") });
      return;
    }
    let live = true;
    setQuote(null);
    quotePlan(pick, cycle, pay, pay === "USD" && auto).then((q) => live && setQuote(q)).catch((e) => live && setQuote({ error: e.message }));
    return () => { live = false; };
  }, [pick, cycle, pay, auto, pickIsPay, subscribed, pricing, founding]);

  const WHY = {
    wrong: tx("That code isn't right. Check the spelling and try again."),
    full: tx("All the founding places are taken."),
    ended: tx("Your founding price ended when your plan did."),
  };
  const applyCode = async (e) => {
    e.preventDefault();
    if (!String(code || "").trim()) return;
    setBusy("code"); setCodeErr("");
    try {
      const r = await claimFounding(code);
      if (r.ok) { setFounding({ price: r.price }); setCode(null); setCycle("month"); }
      else setCodeErr(WHY[r.reason] || WHY.wrong);
    } catch { setCodeErr(tx("We couldn't check that code. Please try again.")); }
    setBusy("");
  };

  const tryFree = async () => {
    setBusy("trial");
    try {
      const r = await startTrial();
      if (r?.error === "trial_used") toast(tx("You've already had your free trial."));
      else { onPlan?.({ ...plan, plan: "pro", status: "trialing", trial_used: true, trial_ends_at: r?.trial_ends_at || new Date(Date.now() + TRIAL_DAYS * 864e5).toISOString() }); toast(tx("Pro is on for {n} days. Enjoy!", { n: TRIAL_DAYS }), true); }
    } catch (e) { toast(tx("That didn't work: {err}", { err: e.message })); }
    setBusy("");
  };

  const go = async () => {
    const key = pick;
    setBusy(key);
    try {
      if (subscribed && key === "free") { const r = await cancelPlan(); toast(tx("Done. You keep {plan} until {date}, and you won't be charged again.", { plan: tx(NAME[plan.plan]), date: longDate(r.at || plan.until) }), true); await reload?.(); setPick(null); setBusy(""); return; }
      if (subscribed && rank(key) < mine) { const r = await switchPlan(key); toast(tx("Done. You keep {plan} until {date}, then move to {next}.", { plan: tx(NAME[plan.plan]), date: longDate(r.at || plan.until), next: tx(NAME[key]) }), true); await reload?.(); setPick(null); setBusy(""); return; }
      if (key !== "free") {
        // Bachs' pop-up over Jovita. When it says paid, wait for Bachs to confirm it to Jovita's server, then switch the plan on here.
        const how = await payForPlan(key, cycle, pay, pay === "USD" && auto, {
          completed: async () => {
            setBusy("confirming");
            await confirmUntilPaid(); // asks Bachs directly, so it doesn't depend on the webhook arriving
            const p = await waitForPaidPlan(2);
            if (p) { onPlan?.(p); await reload?.(); setPick(null); toast(tx("Payment received. Welcome to {plan}!", { plan: tx(NAME[p.plan]) }), true); }
            else toast(tx("We're still confirming your payment. It can take a minute, so refresh shortly."));
            setBusy("");
          },
          closed: () => setBusy(""),
        });
        if (how === "popup") setBusy("popup");
        return; // the pop-up is open (busy until it closes), or the full Bachs page is loading
      }
      await requestUpgrade(key, cycle); // gifted or manually paid plans: we switch them by hand
      setAsked(key); setPick(null);
    } catch (e) { toast(tx("That didn't work: {err}", { err: e.message })); }
    setBusy("");
  };

  const cycleSwitch = (
    <div className="cycle-switch" role="group" aria-label={tx("How you pay")}>
      <button type="button" aria-pressed={cycle === "month"} onClick={() => setCycle("month")}>{tx("Monthly")}</button>
      <button type="button" aria-pressed={cycle === "year"} onClick={() => setCycle("year")}>{tx("Yearly")} <span className="save">{tx("Save {n}%", { n: YEARLY_OFF })}</span></button>
    </div>
  );
  const curSwitch = (
    <div className="cur-switch" role="group" aria-label={tx("Show prices in")}>
      {DISPLAY_CURRENCIES.map((c) => <button key={c} type="button" aria-pressed={show === c} disabled={c !== "NGN" && !(Number(pricing?.rates?.[c]) > 0)} onClick={() => { chosen.current = true; setCur(c); }}>{CURRENCY_LABEL[c]}</button>)}
    </div>
  );

  // Step 2: what you're about to pay for
  if (pick) {
    const P = PLANS.find((x) => x.key === pick);
    const down = subscribed && rank(pick) < mine;
    const renewing = subscribed && pick === plan.plan;
    const q = quote && !quote.error ? quote : null;
    const approx = q && show !== q.currency && pricing ? convert(q.currency === "NGN" ? q.amount : q.amount * Number(pricing.rates?.[q.currency] || 0), show, pricing.rates, 0) : null;
    return (
      <div className="plan-confirm">
        <button type="button" className="btn btn-ghost btn-sm pcf-back" onClick={() => setPick(null)}><Icon name="arrow" />{tx("All plans")}</button>
        <div className="pcf-head">
          <p className="eyebrow">{renewing ? tx("Renew") : down ? tx("Switch plan") : tx("Upgrade")}</p>
          <h3 className="h-l">{pick === "free" ? tx("Move to Free") : tx("Jovita {plan}", { plan: tx(P.name) })}</h3>
          <p className="sub">{tx(P.line)}</p>
        </div>
        {pickIsPay && cycleSwitch}
        {pickIsPay && ways.length > 1 && (
          <div className="pcf-pay" role="radiogroup" aria-label={tx("Pay in")}>
            {ways.map((w) => <label key={w} className="check"><input type="radio" name="pcf-pay" checked={pay === w} onChange={() => setPay(w)} />{w === "NGN" ? tx("Pay in naira (₦)") : w === "USD" ? tx("Pay in US dollars ($)") : tx("Pay with mobile money ({c})", { c: CURRENCY_LABEL[w] })}</label>)}
            {pay === "USD" && <label className="check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{tx("Renew automatically with my card")}</label>}
          </div>
        )}
        {down && <p className="pcf-note"><Icon name="clock" />{tx("Changes to a smaller plan start at your next payment, on {date}.", { date: renewDate })}</p>}
        {pickIsPay && (
          <div className="pcf-total">
            <span>{tx("You pay today")}</span>
            <b>{q ? fmtPrice(q.amount, q.currency) : quote?.error ? "—" : tx("Working it out…")}</b>
            {approx ? <small className="sub">{tx("About {p}", { p: fmtPrice(approx, show) })}</small> : null}
            {q && Number(q.credit) > 0 && (q.bonus_days
              ? <small className="sub">{txn(q.bonus_days, "Your unused {old} days are added on: {n} extra day.", "Your unused {old} days are added on: {n} extra days.", { old: tx(NAME[plan.plan]) })}</small>
              : <small className="sub">{tx("Includes {c} off for your unused {old} days.", { c: fmtPrice(q.currency === "NGN" ? q.credit : Math.floor(q.credit / Number(pricing?.rates?.[q.currency] || 1)), q.currency), old: tx(NAME[plan.plan]) })}</small>)}
            {quote?.error && <small className="err">{quote.error}</small>}
          </div>
        )}
        {pickIsPay && pick === "pro" && (founding
          ? <p className="pcf-found"><Icon name="star" />{cycle === "month" ? tx("Founding member price. It's yours for as long as you keep your plan.") : tx("The founding member price is for paying monthly.")}</p>
          : code === null
            ? <button type="button" className="btn btn-ghost btn-sm pcf-code-open" onClick={() => setCode("")}>{tx("Have a code?")}</button>
            : <form className="pcf-code" onSubmit={applyCode}>
                <label className="field"><span>{tx("Your code")}</span><input className="input" value={code} autoFocus autoComplete="off" maxLength={40} aria-invalid={!!codeErr} aria-describedby={codeErr ? "pcf-code-err" : undefined} onChange={(e) => { setCode(e.target.value); setCodeErr(""); }} /></label>
                <button className="btn btn-secondary" disabled={busy === "code" || !code.trim()}>{busy === "code" ? tx("Checking…") : tx("Use code")}</button>
                {codeErr && <small id="pcf-code-err" className="err" role="alert">{codeErr}</small>}
              </form>)}
        <ul className="pcf-points">
          {pick === "free" ? <>
            {subscribed && <li><Icon name="check" />{tx("You keep {plan} until {date}. After that, you won't be charged again.", { plan: tx(NAME[plan.plan]), date: renewDate })}</li>}
            <li><Icon name="check" />{tx("You keep everything you've made.")}</li>
            <li><Icon name="check" />{tx("Your logo comes off client pages and Ask Jovita goes back to 10 questions.")}</li>
          </> : down ? <>
            <li><Icon name="check" />{tx("You keep {plan} until {date}. Nothing changes before then.", { plan: tx(NAME[plan.plan]), date: renewDate })}</li>
            <li><Icon name="check" />{tx("From {date}, you pay the {plan} price instead.", { date: renewDate, plan: tx(P.name) })}</li>
          </> : <>
            <li><Icon name="lock" />{MOMO[pay] ? tx("Pay from your phone with mobile money.") : pay === "USD" ? tx("Pay securely by card.") : tx("Pay securely by card, bank transfer or OPay.")}</li>
            <li><Icon name="check" />{renewing ? tx("Your new period starts when the current one ends, so nothing is lost by paying early.") : tx("{plan} switches on the moment your payment is confirmed.", { plan: tx(P.name) })}</li>
            <li><Icon name="clock" />{pay === "USD" && auto ? tx("Renews automatically. Cancel any time from Settings.") : tx("Nothing is charged automatically. We email you a pay link a week before it ends.")}</li>
          </>}
        </ul>
        <button type="button" className={`btn ${pick === "free" ? "btn-secondary" : "btn-primary"} pcf-go`} disabled={!!busy || (pickIsPay && !q)} onClick={go}>
          {busy === "confirming" ? tx("Confirming your payment with Bachs…") : busy === "popup" ? tx("Finish paying in the Bachs window") : busy ? (pickIsPay ? tx("Opening the secure payment page…") : tx("One moment…")) : pick === "free" ? (subscribed ? tx("Move to Free on {date}", { date: renewDate }) : tx("Move to Free")) : down ? tx("Switch to {plan} on {date}", { plan: tx(P.name), date: renewDate }) : tx("Continue to payment")}
        </button>
        {pickIsPay && <small className="sub pcf-fine">{MOMO[pay] ? tx("Payments are handled by Bachs, a separate payments company.") : tx("Payments are handled by Bachs. Jovita never sees your card.")}</small>}
      </div>
    );
  }

  return (
    <>
    <div className="plan-switches">{cycleSwitch}{curSwitch}</div>
    <div className={`plans ${compact ? "compact" : ""}`}>
      {PLANS.map((p) => {
        const a = amount(p.key);
        const current = trial ? false : plan.plan === p.key;
        const onTrial = trial && p.key === "pro";
        const down = !trial && rank(p.key) < mine;
        const freeInTrial = trial && p.key === "free";
        const waiting = next === p.key;
        const btn = waiting ? <button type="button" className="btn pc-mine" disabled>{tx("Starts {date}", { date: renewDate })}</button>
          : current ? <button type="button" className="btn pc-mine" disabled>{tx("Your plan")}</button>
          : freeInTrial ? <button type="button" className="btn pc-mine" disabled>{tx("After your trial")}</button>
          : <button type="button" className={`btn ${down ? "btn-secondary" : p.key === "pro" ? "btn-joy" : "btn-primary"}`} disabled={!!busy} onClick={() => setPick(p.key)}>
              {onTrial ? tx("Pay for Pro now") : down ? tx("Switch to {plan}", { plan: tx(p.name) }) : tx("Upgrade to {plan}", { plan: tx(p.name) })}
            </button>;
        const monthlyOfYear = cycle === "year" && a ? roundUp(show, a.value / 12) : 0;
        const fullYear = cycle === "year" && pricing ? priceIn(pricing, p.key, "month", show, false) : 0;
        return (
          <article key={p.key} className={`plan-card ${p.key === "pro" ? "featured" : ""} ${current || onTrial ? "is-current" : ""}`}>
            <div className="pc-top">
              <h3>{tx(p.name)}</h3>
              {current ? <span className="pill p-neutral">{tx("Your plan")}</span> : onTrial ? <span className="pill p-joy">{txn(daysLeft(plan.trial_ends_at), "Trial · {n} day left", "Trial · {n} days left")}</span> : p.badge && !down ? <span className="pill p-joy">{tx(p.badge)}</span> : null}
            </div>
            <p className="pc-price">{!pricing ? <b>&nbsp;</b> : !a ? <><b>{fmtPrice(0, show)}</b><span>{tx("/ month")}</span></> : <><b>{fmtPrice(a.value, a.currency)}</b><span>{cycle === "year" ? tx("/ year") : tx("/ month")}</span></>}</p>
            {cycle === "year" && a && fullYear > 0 && <p className="pc-year sub">{tx("Like paying {m} a month. You save {s}.", { m: fmtPrice(monthlyOfYear, show), s: fmtPrice(Math.max(0, fullYear * 12 - a.value), show) })}</p>}
            {a?.founding && <p className="pc-offer"><b><Icon name="star" />{tx("Founding member")} <s>{fmtPrice(a.full, show)}</s></b><span>{tx("Yours for as long as you keep your plan.")}</span></p>}
            {a?.offer && cycle === "month" && !current && !down && <OfferNote offer={a.offer} full={fmtPrice(a.full, show)} />}
            <p className="sub">{tx(p.line)}</p>
            <ul>{p.features.map((f) => <li key={f}><Icon name="check" />{tx(f)}</li>)}</ul>
            <div className="pc-foot">
              {asked === p.key ? <p className="pc-asked"><Icon name="check" />{tx("Got it. We'll confirm the change by email. You keep everything until then.")}</p> : btn}
              {p.key === "pro" && canTrial && !asked && (
                <button type="button" className="btn btn-ghost btn-sm pc-trial" disabled={!!busy} onClick={tryFree}>{busy === "trial" ? tx("One moment…") : tx("Or try it free for {n} days, no card", { n: TRIAL_DAYS })}</button>
              )}
            </div>
          </article>
        );
      })}
    </div>
    {show !== "NGN" && <p className="sub plan-cur-note">{MOMO[ways[0]] ? tx("Prices in {c} use today's exchange rate. You pay with mobile money.", { c: CURRENCY_LABEL[show] }) : pricing?.usd_enabled ? (show === "USD" ? tx("Prices use today's exchange rate. You pay in US dollars, by card.") : tx("Prices in {c} use today's exchange rate. At checkout you pay in US dollars, by card.", { c: CURRENCY_LABEL[show] })) : tx("Prices in {c} use today's exchange rate. You pay in naira.", { c: CURRENCY_LABEL[show] })}</p>}
    </>
  );
}

// "20% off · Launch offer — first 3 months, then ₦15,000. Ends 25 October."
function OfferNote({ offer, full }) {
  return (
    <p className="pc-offer">
      <b><Icon name="star" />{tx("{n}% off", { n: offer.percent_off })}{offer.label ? ` · ${offer.label}` : ""} <s>{full}</s></b>
      <span>{offer.months ? txn(offer.months, "First month, then {price}.", "First {n} months, then {price}.", { price: full }) : tx("For as long as you stay subscribed.")}{offer.ends_at ? " " + tx("Offer ends {date}.", { date: longDate(offer.ends_at) }) : ""}</span>
    </p>
  );
}

function sheetText(plan, auto) {
  if (plan.status === "gift") return [tx("You have {plan} free", { plan: plan.plan === "studio" ? "Studio" : "Pro" }), plan.until ? tx("A gift from the Jovita team, until {date}. Enjoy!", { date: longDate(new Date(new Date(plan.until).getTime() - 864e5).toISOString()) }) : tx("A gift from the Jovita team. Enjoy!")];
  if (plan.status === "trialing") return [tx("You're trying Pro"), tx("Your trial ends on {date}. Upgrade any time to keep Pro.", { date: longDate(plan.trial_ends_at) })];
  const top = plan.plan === "studio" ? tx("You're on Studio, our top plan") : tx("You're on Pro");
  // Paid with Bachs: ended but still in the grace days
  if (plan.plan !== "free" && plan.until && plan.grace_until && new Date(plan.until) < new Date()) return [top, tx("Your plan ended on {date}. Pay by {grace} to keep everything.", { date: longDate(plan.until), grace: longDate(plan.grace_until) })];
  if (auto && plan.until && plan.plan !== "free") return [top, plan.status === "past_due" ? tx("Your last automatic payment didn't go through. Pay from Settings › Plan to keep your plan.") : tx("Renews automatically on {date}. Cancel any time in Settings › Plan.", { date: longDate(plan.until) })];
  if (plan.until && plan.plan !== "free") { const d = longDate(plan.until); const left = Math.ceil((new Date(plan.until) - Date.now()) / 864e5); return [top, left <= 7 ? tx("Your plan ends on {date}, in {n} days. Renew to keep everything.", { date: d, n: Math.max(0, left) }) : tx("Paid until {date}. We'll email you a pay link a week before.", { date: d })]; }
  if (plan.plan === "studio") return [top, tx("You have everything Jovita offers. Need less? You can downgrade to Pro or Free any time.")];
  if (plan.plan === "pro") return [top, tx("Want unlimited Jovita and priority help? Studio has it. Need less? You can downgrade any time.")];
  return [tx("Do more with Pro"), tx("Your brand on every client page, and Jovita doing more of the work.")];
}

export function UpgradeSheet({ plan, onPlan, onClose }) {
  const { studio } = useData();
  const [title, sub] = sheetText(plan, !!(studio.plan_autorenew && studio.bachs_subscription_id));
  return (
    <Modal label={tx("Plans")} onClose={onClose} wide>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
        <div style={{ flex: 1 }}><h2 className="h-l">{title}</h2><p className="sub">{sub}</p></div>
        <CloseBtn onClick={onClose} />
      </div>
      <PlanCards plan={plan} onPlan={onPlan} compact />
    </Modal>
  );
}

// "12 / 300 this month", "7 / 10 free questions", "Unlimited"
export function QuotaMeter({ quota }) {
  if (!quota) return null;
  const label = quota.period === "total" ? tx("Free Jovita questions used") : tx("Jovita questions this month");
  if (quota.limit == null) return <div className="plan-use"><span className="sub">{label}</span><b>{quota.used} · {tx("Unlimited")}</b></div>;
  const pct = Math.min(100, Math.round((quota.used / Math.max(1, quota.limit)) * 100));
  return (
    <div className="plan-use">
      <span className="sub">{label}</span>
      <b>{quota.used} / {quota.limit}</b>
      <span className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={quota.limit} aria-valuenow={quota.used} aria-label={label}><i style={{ width: pct + "%" }} /></span>
    </div>
  );
}

// Settings › Plan: the plan, "Manage plan" (next payment, history, cancel at period end), and the plans to pick from
export function PlanTab({ plan, onPlan }) {
  const { studio } = useData();
  const toast = useToast();
  const [quota, setQuota] = useState(null);
  const [waiting, setWaiting] = useState(() => new URLSearchParams(window.location.search).get("paid") === "1");
  // From the website ("Choose Studio"), a pay-link email (?renew=1) or "Pay now": open the payment step
  const [ask, setAsk] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    const buy = q.get("buy"), cyc = q.get("cycle");
    const renewTo = studio.plan_next && studio.plan_next !== "free" ? studio.plan_next : plan.plan;
    const p = ["pro", "studio"].includes(buy) ? buy : q.get("renew") === "1" && plan.plan !== "free" ? renewTo : null;
    return p ? { plan: p, cycle: ["month", "year"].includes(cyc) ? cyc : null, n: 1 } : null;
  });
  useEffect(() => {
    const u = new URL(window.location.href);
    if (["buy", "renew", "cycle"].some((k) => u.searchParams.has(k))) { ["buy", "renew", "cycle"].forEach((k) => u.searchParams.delete(k)); window.history.replaceState(null, "", u); }
  }, []);
  useEffect(() => { supabase.rpc("jovita_quota").then(({ data }) => data && setQuota(data)).catch(() => {}); }, [plan.plan, plan.status]);
  // Opening the Plan page: if a payment went through but Jovita wasn't told (closed the pop-up early, a lost webhook),
  // ask Bachs now and switch the plan on
  useEffect(() => {
    if (waiting || new URLSearchParams(location.search).get("paid") === "storage") return; // the storage card handles that one
    let gone = false;
    confirmPayment().then(async (r) => {
      if (gone || !(r?.applied > 0)) return;
      const p = await waitForPaidPlan(2);
      if (p) { onPlan?.(p); toast(tx("Payment received. Welcome to {plan}!", { plan: tx(NAME[p.plan]) }), true); }
    }).catch(() => {});
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Back from Bachs: wait for the webhook to switch the plan on (the browser's word alone never does)
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    confirmUntilPaid().then(() => waitForPaidPlan(2)).then((p) => {
      if (gone) return;
      setWaiting(false);
      const u = new URL(window.location.href); u.searchParams.delete("paid"); u.searchParams.delete("checkout_id"); window.history.replaceState(null, "", u);
      if (p) { onPlan?.(p); toast(tx("Payment received. Welcome to {plan}!", { plan: tx(NAME[p.plan]) }), true); }
      else toast(tx("We're still confirming your payment. It can take a minute, so refresh shortly."));
    });
    return () => { gone = true; };
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  const trial = plan.status === "trialing";
  const [, sub] = sheetText(plan, !!(studio.plan_autorenew && studio.bachs_subscription_id));
  const renewTo = studio.plan_next && studio.plan_next !== "free" ? studio.plan_next : plan.plan;
  return (
    <>
    <section className="card set-card">
      <div className="set-head"><h2 className="h-m">{tx("Your plan")}</h2></div>
      <div className="plan-now">
        <div>
          <b>{trial ? tx("Pro trial") : tx("{plan} plan", { plan: tx(NAME[plan.plan]) })}</b>
          <span className="sub">{trial ? tx("Ends on {date}. You go back to Free after, unless you upgrade.", { date: longDate(plan.trial_ends_at) }) : sub}</span>
        </div>
        <QuotaMeter quota={quota} />
      </div>
      {waiting && <p className="pc-asked"><Icon name="check" />{tx("Thanks! Confirming your payment with Bachs…")}</p>}
      <ManagePlan plan={plan} onPay={() => setAsk((a) => ({ plan: renewTo, cycle: studio.plan_cycle || "month", n: (a?.n || 0) + 1 }))} />
      <PlanCards plan={plan} onPlan={onPlan} ask={ask} />
    </section>
    <StorageCard plan={plan} />
    </>
  );
}

// Manage plan: what you're on, when the next payment is, every payment so far, and cancel at the end of the period
function ManagePlan({ plan, onPay }) {
  const { studio, reload } = useData();
  const toast = useToast();
  const [pays, setPays] = useState(null);
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState(false);
  useEffect(() => { loadPayments().then(setPays).catch(() => setPays([])); }, [plan.plan, plan.until, studio.plan_next]);
  const bachs = studio.billing_provider === "bachs" && plan.plan !== "free" && plan.status !== "trialing";
  if (!bachs && !(pays || []).length) return null;
  const auto = !!(studio.plan_autorenew && studio.bachs_subscription_id);
  const cancelling = studio.plan_next === "free";
  const ended = plan.until && new Date(plan.until) < new Date();
  const nextLine = !bachs ? null
    : cancelling ? tx("Ends on {date}. You won't be charged again.", { date: longDate(plan.until) })
    : studio.plan_next ? tx("Moves to {next} on {date}.", { next: tx(NAME[studio.plan_next]), date: longDate(plan.until) })
    : auto ? tx("Renews automatically on {date}.", { date: longDate(plan.until) })
    : ended ? tx("Ended on {date}. Pay by {grace} to keep it.", { date: longDate(plan.until), grace: longDate(plan.grace_until || plan.until) })
    : tx("Next payment due {date}. We'll email you a pay link a week before.", { date: longDate(plan.until) });
  const doCancel = async () => {
    setBusy("cancel");
    try { await cancelPlan(); await reload?.(); toast(tx("Done. You keep {plan} until {date}, and you won't be charged again.", { plan: tx(NAME[plan.plan]), date: longDate(plan.until) }), true); setSure(false); }
    catch (e) { toast(tx("That didn't work: {err}", { err: e.message })); }
    setBusy("");
  };
  const doKeep = async () => {
    setBusy("keep");
    try { await resumePlan(); await reload?.(); toast(tx("Done. You're staying on {plan}.", { plan: tx(NAME[plan.plan]) }), true); }
    catch (e) { toast(tx("That didn't work: {err}", { err: e.message })); }
    setBusy("");
  };
  const KIND = { new: "New plan", renewal: "Renewal", upgrade: "Upgrade" };
  return (
    <div className="manage-plan">
      <h3 className="h-m" style={{ fontSize: 18 }}>{tx("Manage plan")}</h3>
      {bachs && (
        <div className="mp-row">
          <div><b>{tx("{plan}, {cycle}", { plan: tx(NAME[plan.plan]), cycle: studio.plan_cycle === "year" ? tx("yearly") : tx("monthly") })}</b><span className="sub">{nextLine}</span></div>
          <div className="mp-act">
            {!auto && !cancelling && <button type="button" className="btn btn-primary btn-sm" onClick={onPay}>{ended ? tx("Pay now to keep it") : tx("Pay now")}</button>}
            {cancelling && !studio.bachs_subscription_id && <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={doKeep}>{busy === "keep" ? tx("One moment…") : tx("Keep {plan}", { plan: tx(NAME[plan.plan]) })}</button>}
            {!cancelling && (sure
              ? <span className="mp-sure"><span>{tx("Cancel at the end of the period?")}</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => setSure(false)}>{tx("No")}</button><button type="button" className="btn btn-sm btn-danger" disabled={!!busy} onClick={doCancel}>{busy === "cancel" ? tx("One moment…") : tx("Yes, cancel")}</button></span>
              : <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSure(true)}>{tx("Cancel plan")}</button>)}
          </div>
        </div>
      )}
      {pays?.length > 0 && (
        <div className="mp-history">
          <table>
            <thead><tr><th>{tx("Date")}</th><th>{tx("What")}</th><th>{tx("Amount")}</th><th>{tx("Status")}</th><th>{tx("Reference")}</th></tr></thead>
            <tbody>{pays.map((x) => (
              <tr key={x.id}>
                <td>{longDate(x.paid_at)}</td>
                <td>{tx(NAME[x.plan] || x.plan)}{x.cycle ? ` · ${x.cycle === "year" ? tx("yearly") : tx("monthly")}` : ""}{x.kind ? ` · ${tx(KIND[x.kind] || x.kind)}` : ""}</td>
                <td className="num">{fmtPrice(x.amount, x.currency)}</td>
                <td><span className={`pill ${x.status === "paid" ? "p-success" : x.status === "failed" ? "p-danger" : "p-neutral"}`} title={x.failure_reason || ""}>{x.status === "paid" ? tx("Paid") : x.status === "failed" ? tx("Failed") : tx(x.status)}</span></td>
                <td className="mp-ref">{x.reference}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const gbText = (b) => { const g = Number(b) / 1024 ** 3; return g >= 1000 ? `${(g / 1024).toFixed(g % 1024 ? 1 : 0)} TB` : g >= 1 ? `${Math.round(g)} GB` : `${Math.round(Number(b) / 1024 ** 2)} MB`; };

// Sidebar: gallery storage at a glance. Opens Settings › Plan.
const sizeText = (b) => {
  const n = Number(b) || 0, g = n / 1024 ** 3;
  if (g >= 1000) return `${(g / 1024).toFixed(1).replace(/\.0$/, "")} TB`;
  if (g >= 10) return `${Math.round(g)} GB`;
  if (g >= 1) return `${g.toFixed(1).replace(/\.0$/, "")} GB`;
  return `${Math.round(n / 1024 ** 2)} MB`;
};
export function SideStorage({ plan, refresh }) {
  const [q, setQ] = useState(null);
  useEffect(() => { supabase.rpc("storage_quota").then(({ data }) => data && setQ(data)).catch(() => {}); }, [plan?.plan, plan?.status, refresh]);
  if (!q) return null;
  const used = Number(q.used) || 0, limit = Number(q.limit) || 0;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const level = pct >= 90 ? "is-full" : pct >= 80 ? "is-high" : "";
  return (
    <Link to="/settings?tab=plan" className={`side-store ${level}`} title={tx("Gallery storage")}>
      <span className="sst-top"><Icon name="drive" /><b>{tx("Storage")}</b><span className="sst-pct num">{pct}%</span></span>
      <span className="sst-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tx("Gallery storage")}><i style={{ width: Math.max(pct, used ? 2 : 0) + "%" }} /></span>
      <span className="sst-sub num">{tx("{used} of {limit}", { used: sizeText(used), limit: sizeText(limit) })}</span>
    </Link>
  );
}

// Settings › Plan: how much gallery space is used, and extra storage (250 GB for ₦7,500 a month or the same in dollars, paid with Bachs one month at a time)
export function StorageCard({ plan }) {
  const { studio } = useData();
  const toast = useToast();
  const [q, setQ] = useState(null);
  const [extra, setExtra] = useState(null); // the studio's extra storage, while it lasts
  const [offer, setOffer] = useState({ gb: 250, price_ngn: 7500 });
  const [busy, setBusy] = useState("");
  const load = () => {
    supabase.rpc("storage_quota").then(({ data }) => data && setQ(data)).catch(() => {});
    supabase.from("storage_addons").select("*").eq("status", "active").gt("ends_at", new Date().toISOString()).order("ends_at", { ascending: false }).limit(1)
      .then(({ data }) => setExtra(data?.[0] || null)).catch(() => {});
  };
  useEffect(load, [plan.plan, plan.status]);
  const [pricing, setPricing] = useState(null);
  useEffect(() => { loadPricing().then((p) => { setPricing(p); if (p?.addon) setOffer(p.addon); }); }, []);
  // Back from the Bachs page (?paid=storage): ask Bachs, then show the new space
  useEffect(() => {
    if (new URLSearchParams(location.search).get("paid") !== "storage") return;
    confirmUntilPaid().then(() => { load(); toast(tx("Payment received. Your extra space is ready."), true); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const paid = plan.plan !== "free" && plan.status !== "trialing";
  // The same rule as the plans: naira studios pay in naira, mobile money countries by mobile money, everyone else in dollars
  const home = studio.home_currency || "NGN", want = payIn(home === "NGN" || home === "USD" ? momoHere() || home : home, pricing);
  const local = want === "NGN" ? null : convert(offer.price_ngn, want, pricing?.rates, pricing?.buffer_pct);
  const payCur = local ? want : "NGN", price = fmtPrice(local || offer.price_ngn, payCur);
  const buy = async () => {
    setBusy("buy");
    try {
      const how = await payForStorage(payCur, {
        completed: async () => {
          setBusy("confirming");
          await confirmUntilPaid();
          load();
          toast(tx("Payment received. Your extra space is ready."), true);
          setBusy("");
        },
        closed: () => setBusy(""),
      });
      if (how !== "popup") return; // the full Bachs page is loading
    } catch (e) { toast(tx("That didn't work: {err}", { err: e.message })); setBusy(""); }
  };
  if (!q) return null;
  const used = Number(q.used) || 0, limit = Number(q.limit) || 0;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <section className="card set-card">
      <div className="set-head"><h2 className="h-m">{tx("Gallery storage")}</h2></div>
      <div className="plan-use storage-use">
        <span className="sub">{tx("{used} of {limit} used", { used: gbText(used), limit: gbText(limit) })}</span>
        <span className={`meter ${pct >= 90 ? "is-full" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tx("Gallery storage")}><i style={{ width: pct + "%" }} /></span>
      </div>
      <p className="sub" style={{ fontSize: 14 }}>{tx("Photos and videos are kept exactly as you upload them, at full quality. Clients download the originals.")}</p>
      {extra && (
        <ul className="addon-list">
          <li><span><b>{tx("+{gb} GB extra", { gb: extra.gb })}</b> <span className="sub">{tx("until {date}", { date: longDate(extra.ends_at) })}</span></span></li>
        </ul>
      )}
      {paid
        ? <>
            <p><button type="button" className="btn btn-secondary" disabled={!!busy} onClick={buy}><Icon name="plus" />
              {busy === "confirming" ? tx("Confirming your payment…") : busy ? tx("One moment…")
                : extra ? tx("Add another month: {price}", { price }) : tx("Add {gb} GB for {price} a month", { gb: offer.gb, price })}</button></p>
            <p className="sub" style={{ fontSize: 13 }}>{tx("Paid one month at a time, nothing is charged automatically. If it runs out, nothing is deleted, but new uploads pause while you're over your space.")}</p>
          </>
        : <p className="sub" style={{ fontSize: 14 }}>{plan.plan === "free" ? tx("Need more space? Pro has 100 GB and Studio has 1 TB.") : tx("Extra storage can be added once your trial becomes a paid plan.")}</p>}
    </section>
  );
}
