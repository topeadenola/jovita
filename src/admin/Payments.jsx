// Jovita HQ › Payments (update 45): who pays with Bachs, every payment, failed payments, and today's exchange rates.
// Also where the naira prices (monthly and yearly), the rate buffer % and the grace days are changed, without code.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { api } from "./api";
import { SmileMark } from "./Celebrate";
import { convert } from "../../supabase/functions/_shared/billing.ts";
import { PLAN_LABEL, SYM, date, money, n } from "./util";

const RATE_CURS = ["USD", "GBP", "EUR", "XOF", "GHS", "TZS"];
const Pill = ({ plan }) => <span className={`pill p-${plan}`}><i />{PLAN_LABEL[plan] || plan}</span>;
const exact = (v, cur) => (cur === "NGN" ? "₦" : SYM[cur] || "") + Number(v || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 });

export default function Payments({ ctx }) {
  const { sample } = ctx;
  const [subs, setSubs] = useState(null);
  const [pays, setPays] = useState(null);
  const [rates, setRates] = useState([]);
  const [settings, setSettings] = useState(null);
  const [prices, setPrices] = useState([]);
  const [names, setNames] = useState(new Map());
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(""), 1800); };

  useEffect(() => {
    if (sample) { setSubs([]); setPays([]); return; }
    const need = (e) => setErr(/billing_|exchange_rates|admin_billing|does not exist|schema cache/i.test(e?.message || "") ? "Run update 45 (supabase/RUN-UPDATE-45.sql) in Supabase to see payments." : e?.message || String(e));
    supabase.rpc("admin_billing_subscribers").then(({ data, error }) => { if (error) need(error); setSubs(data || []); });
    supabase.from("billing_payments").select("*").eq("provider", "bachs").order("paid_at", { ascending: false }).limit(300).then(({ data, error }) => { if (error) need(error); setPays(data || []); });
    supabase.from("exchange_rates").select("*").order("day", { ascending: false }).limit(40).then(({ data }) => setRates(data || []));
    supabase.from("billing_settings").select("*").eq("id", 1).maybeSingle().then(({ data }) => setSettings(data || null));
    api.prices().then(setPrices).catch(() => {});
    api.allStudios(false).then((l) => setNames(new Map(l.map((x) => [x.id, x.name])))).catch(() => {});
  }, [sample]);

  const today = rates.length ? rates[0].day : null;
  const latest = useMemo(() => Object.fromEntries(RATE_CURS.map((c) => [c, rates.find((r) => r.currency === c)])), [rates]);
  const paid = (pays || []).filter((p) => p.status === "paid");
  const failed = (pays || []).filter((p) => p.status === "failed");
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const thisMonth = paid.filter((p) => new Date(p.paid_at) >= monthStart);
  const totals = thisMonth.reduce((a, p) => ({ ...a, [p.currency]: (a[p.currency] || 0) + Number(p.amount) }), {});
  const active = (subs || []).filter((s) => s.plan !== "free");
  const ngnRow = (plan) => prices.find((x) => x.plan === plan && x.currency === "NGN") || {};

  const savePrice = async (plan, field, v) => {
    const row = { ...ngnRow(plan), plan, currency: "NGN", [field]: Number(v) || 0 };
    setPrices((l) => [...l.filter((x) => !(x.plan === plan && x.currency === "NGN")), row]);
    try { await api.savePrice({ plan, currency: "NGN", monthly_amount: Number(row.monthly_amount) || 0, yearly_amount: Number(row.yearly_amount) || 0 }); flash("Price saved"); } catch (e) { setErr(e.message); }
  };
  const saveSetting = async (patch) => {
    setSettings((s) => ({ ...s, ...patch }));
    const { error } = await supabase.from("billing_settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) setErr(error.message); else flash("Saved");
  };

  return (
    <>
      <div className="page-head">
        <div><p className="eyebrow">Payments</p><h1 className="h-l" style={{ marginTop: 6 }}>Bachs payments</h1>
          <p className="sub">Pro and Studio paid into the HorploadWorks Bachs account. A plan only switches on when Bachs confirms the payment to Jovita's server.</p></div>
        {msg && <span className="pill p-good">{msg}</span>}
      </div>
      {err && <p className="err">{err}</p>}
      {sample && <p className="sub">Turn off sample data to see real payments.</p>}
      <div className="grid g-kpi">
        <div className="card kpi hero"><span className="kpi-label">Paying subscribers</span><span className="kpi-value">{n(active.length)}</span><div className="kpi-foot">{n(active.filter((s) => s.plan === "pro").length)} Pro · {n(active.filter((s) => s.plan === "studio").length)} Studio · {n(active.filter((s) => s.subscription).length)} renew automatically</div></div>
        <div className="card kpi"><span className="kpi-label">Paid this month</span><span className="kpi-value">{totals.NGN ? money(totals.NGN, "NGN") : money(0)}</span><div className="kpi-extra">{Object.keys(totals).filter((c) => c !== "NGN").map((c) => <span key={c}>{money(totals[c], c)}</span>)}</div><div className="kpi-foot">{n(thisMonth.length)} {thisMonth.length === 1 ? "payment" : "payments"}</div></div>
        <div className="card kpi"><span className="kpi-label">Failed payments</span><span className="kpi-value">{n(failed.length)}</span><div className="kpi-foot">All time, listed below</div></div>
        <div className="card kpi"><span className="kpi-label">Bachs</span><span className="kpi-value">{settings?.bachs_mode === "live" ? "Live" : "Test mode"}</span><div className="kpi-foot">US dollars {settings?.usd_enabled ? "on" : "off"} · mobile money {settings?.momo?.length ? settings.momo.join(", ") : "off"}{settings?.usd_checked_at ? ` · checked ${date(settings.usd_checked_at)}` : ""}</div></div>
      </div>
      <div className="grid g-2">
        <section className="card">
          <div className="card-head"><div><h2 className="h-m">Today's rates</h2><p className="sub">Saved once a day. Prices in other currencies are worked out from naira with these, then rounded up.{today ? ` Latest: ${date(today)}.` : ""}</p></div></div>
          <div className="tscroll"><table className="t"><thead><tr><th>Currency</th><th className="r">Naira per unit</th><th className="r">Pro / month</th><th>Saved</th></tr></thead>
            <tbody>{RATE_CURS.map((c) => { const r = latest[c]; const pro = Number(ngnRow("pro").monthly_amount) || 0; const v = r ? convert(pro, c, { [c]: r.ngn_per_unit }, settings?.buffer_pct) : null;
              return <tr key={c}><td><b>{c}</b> <span className="sub">{SYM[c]}</span></td><td className="r num">{r ? exact(r.ngn_per_unit, "NGN") : "—"}</td><td className="r num">{v ? money(v, c, false) : "—"}</td><td>{r ? `${date(r.day)} · ${r.source}` : "Not yet"}</td></tr>; })}</tbody></table></div>
          {settings && <div className="offer-form" style={{ marginTop: 14 }}>
            <label className="field"><span>Buffer % against rate swings</span><input className="a-input" type="number" min="0" max="50" step="0.5" defaultValue={settings.buffer_pct} key={`b${settings.buffer_pct}`} onBlur={(e) => Number(e.target.value) !== Number(settings.buffer_pct) && saveSetting({ buffer_pct: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })} /></label>
            <label className="field"><span>Grace days after a plan ends</span><input className="a-input" type="number" min="0" max="14" defaultValue={settings.grace_days} key={`g${settings.grace_days}`} onBlur={(e) => Number(e.target.value) !== Number(settings.grace_days) && saveSetting({ grace_days: Math.max(0, Math.min(14, Math.round(Number(e.target.value) || 0))) })} /></label>
          </div>}
        </section>
        <section className="card">
          <div className="card-head"><div><h2 className="h-m">Prices in naira</h2><p className="sub">The base for every currency. New payments use these straight away; people already paid keep what they paid.</p></div></div>
          <div className="tscroll"><table className="t price-table"><thead><tr><th>Plan</th><th className="r">Monthly (₦)</th><th className="r">Yearly (₦)</th></tr></thead>
            <tbody>{["pro", "studio"].map((p) => (
              <tr key={p}><td><Pill plan={p} /></td>
                {["monthly_amount", "yearly_amount"].map((f) => <td key={f} className="r"><input type="number" min="0" step="100" defaultValue={ngnRow(p)[f] ?? ""} key={`${p}${f}${ngnRow(p)[f]}`} aria-label={`${PLAN_LABEL[p]} ${f === "monthly_amount" ? "monthly" : "yearly"} price in naira`} onBlur={(e) => String(ngnRow(p)[f] ?? "") !== e.target.value && savePrice(p, f, e.target.value)} /></td>)}
              </tr>))}</tbody></table></div>
        </section>
      </div>
      <section className="card table-card">
        <div className="card-head" style={{ padding: "20px 22px 0" }}><div><h2 className="h-m">Subscribers</h2><p className="sub">Studios paying with Bachs, soonest to end first</p></div></div>
        {subs?.length ? (
          <div className="tscroll"><table className="t"><thead><tr><th>Studio</th><th>Plan</th><th>Status</th><th>Paid until</th><th>Renewal</th><th className="r">Last payment</th></tr></thead>
            <tbody>{subs.map((s) => (
              <tr key={s.id}><td><b>{s.name}</b><br /><span className="sub">{s.email}</span></td><td><Pill plan={s.plan} /> <span className="sub">{s.plan_cycle === "year" ? "yearly" : s.plan_cycle ? "monthly" : ""}</span></td>
                <td><span className={`pill ${s.plan === "free" ? "" : s.plan_status === "past_due" ? "p-warn" : "p-good"}`}>{s.plan === "free" ? "Back on Free" : s.plan_status === "past_due" ? "Payment due" : "Active"}</span></td>
                <td>{date(s.plan_until)}</td>
                <td>{s.plan_next === "free" ? "Cancelled at period end" : s.plan_next ? `Moving to ${PLAN_LABEL[s.plan_next]}` : s.subscription ? "Automatic (USD card)" : s.plan === "free" ? "—" : "Pay link by email"}</td>
                <td className="r num">{s.last_payment ? `${exact(s.last_payment.amount, s.last_payment.currency)} · ${date(s.last_payment.paid_at)}` : "—"}</td></tr>))}</tbody></table></div>
        ) : subs && <div className="empty"><SmileMark size={44} /><b>No Bachs subscribers yet</b><span>Studios who pay for Pro or Studio show here.</span></div>}
      </section>
      <section className="card table-card">
        <div className="card-head" style={{ padding: "20px 22px 0" }}><div><h2 className="h-m">Payments</h2><p className="sub">Every payment Bachs confirmed</p></div></div>
        {paid.length ? <PayTable rows={paid} names={names} /> : pays && <div className="empty"><SmileMark size={44} /><b>No payments yet</b><span>Confirmed payments land here automatically.</span></div>}
      </section>
      <section className="card table-card">
        <div className="card-head" style={{ padding: "20px 22px 0" }}><div><h2 className="h-m">Failed payments</h2><p className="sub">Declined cards, expired transfers and automatic renewals that didn't go through</p></div></div>
        {failed.length ? <PayTable rows={failed} names={names} failed /> : pays && <p className="sub" style={{ padding: "0 22px 20px" }}>None.</p>}
      </section>
    </>
  );
}

function PayTable({ rows, names, failed }) {
  return (
    <div className="tscroll"><table className="t"><thead><tr><th>Studio</th><th>Plan</th><th>What</th><th>Date</th><th>{failed ? "Why" : "Paid until"}</th><th>Reference</th><th className="r">Amount</th></tr></thead>
      <tbody>{rows.map((p) => (
        <tr key={p.id}><td>{names.get(p.studio_id) || "—"}</td><td><Pill plan={p.plan} /> <span className="sub">{p.cycle === "year" ? "yearly" : p.cycle ? "monthly" : ""}</span></td>
          <td style={{ textTransform: "capitalize" }}>{p.kind || "—"}{Number(p.credit) > 0 ? <span className="sub"> · ₦{Number(p.credit).toLocaleString("en-GB")} credit</span> : null}</td>
          <td>{date(p.paid_at)}</td><td>{failed ? p.failure_reason || "—" : date(p.period_end)}</td>
          <td className="sub" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{p.reference}</td><td className="r num">{exact(p.amount, p.currency)}</td></tr>))}</tbody></table></div>
  );
}
