import { useCallback, useEffect, useRef, useState } from "react";
import { tidyBullets } from "../lib/bullets";
import { useParams } from "react-router-dom";
import { supabase } from "../supabase";
import StudioLogo from "../components/StudioLogo";
import CallSheetView from "../components/CallSheetView";
import Icon, { Mark } from "../components/Icon";
import { Pill, useToast } from "../components/ui";
import { balanceOf, fdate, fday, first, ftime, invState, money } from "../lib/format";
import { fill, values } from "../lib/merge";
import { tx } from "../lib/i18n";
import { LangSwitch } from "../components/Lang";
import { PROVIDERS, bankText } from "../lib/payments";
import { payFlutterwave, payPaystack, renderPayPal } from "../lib/checkout";
import { applyPicks, counts, discountPct, fromTotal, hasDiscount, hasOptions, isChoice, isOptional, layout, openGroups, optionPrices, picUrl, unpick } from "../lib/items";

// A quote's items. With options, the client picks one from each "Choose one" group and ticks any extras they want.
function QuoteItems({ q, items, onPick }) {
  const lay = layout(items);
  const opt = optionPrices(q, items);
  const line = (it) => <><div><b>{it.name}</b>{it.description && <p>{tidyBullets(it.description)}</p>}</div>{opt[it.id]
    ? <span className="num portal-price"><s>{money(opt[it.id].before, q.currency)}</s><b>{money(opt[it.id].after, q.currency)}</b></span>
    : <span className="num">{money(Number(it.qty || 1) * Number(it.price || 0), q.currency)}</span>}</>;
  return (
    <>
      {lay.top.map((p) => <img key={p.id} className="portal-pic" src={picUrl(p.path)} alt="" />)}
      {lay.lines.some(({ it }) => it.name || it.description) && (
        <ul className="portal-items">{lay.lines.filter(({ it }) => it.name || it.description).map(({ it, head }, i) => (
          <li key={it.id || i} className={isChoice(it) || isOptional(it) ? `pick${it.selected ? " on" : ""}` : undefined}>
            {head && <span className="portal-kind">{head === "choice" ? tx("Choose one") : tx("Optional extra: tick to add")}</span>}
            {isChoice(it) || isOptional(it) ? (
              <label>
                <input type={isChoice(it) ? "radio" : "checkbox"} name={isChoice(it) ? `q-${q.id}-${it.group}` : undefined} checked={!!it.selected} onChange={(e) => onPick(it, e.target.checked)} />
                {line(it)}
              </label>
            ) : line(it)}
          </li>
        ))}</ul>
      )}
      {lay.bottom.map((p) => <img key={p.id} className="portal-pic" src={picUrl(p.path)} alt="" />)}
    </>
  );
}

function SignBlock({ title, done, doneText, text, onSign, signLabel }) {
  const [name, setName] = useState("");
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const id = title.replace(/\W+/g, "-").toLowerCase();
  return (
    <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}><h2 className="h-m">{title}</h2><Pill c={done ? "p-success" : "p-warning"}>{done ? tx("Signed") : tx("To do")}</Pill></div>
      {done ? <p className="sub">{doneText}</p> : (
        <>
          <div className="contract-text" style={{ whiteSpace: "pre-wrap", maxHeight: 260 }}>{text}</div>
          <div className="field"><label htmlFor={`${id}-name`}>{tx("Type your full name to sign")}</label><input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <label className="check" htmlFor={`${id}-ok`}><input type="checkbox" id={`${id}-ok`} checked={ok} onChange={(e) => setOk(e.target.checked)} />{" "}{tx("I have read and agree to the above")}</label>
          {err && <p className="err">{err}</p>}
          <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={async () => {
            if (name.trim().length < 2) return setErr(tx("Type your full name to sign."));
            if (!ok) return setErr(tx("Tick the box to agree."));
            setBusy(true); setErr("");
            try { await onSign(name.trim()); } catch (e) { setErr(e.message); } finally { setBusy(false); }
          }}><Icon name="file" />{signLabel}</button>
        </>
      )}
    </section>
  );
}

function PayPalBox({ acct, inv, onPaid }) {
  const box = useRef(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!acct || !box.current) return;
    renderPayPal({ key: acct.public_key, inv, el: box.current, onPaid, onError: setErr }).catch((e) => setErr(e.message));
  }, [acct, inv]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div><div ref={box} style={{ maxWidth: 360 }} />{err && <p className="err">{err}</p>}</div>;
}

export default function Portal() {
  const { token } = useParams();
  const toast = useToast();
  const [d, setD] = useState(undefined);
  const [method, setMethod] = useState("");
  const [paying, setPaying] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_portal", { p_token: token });
    setD(error ? null : data);
  }, [token]);
  useEffect(() => { load(); }, [load]);
  // The call sheet, when the studio has shared it (the client fills in the vendors)
  const [sheet, setSheet] = useState(null);
  useEffect(() => { supabase.rpc("call_sheet_view", { p_token: token }).then(({ data }) => setSheet(data || null), () => {}); }, [token]);
  // Let the studio know their client opened the page (quote / invoice "Viewed")
  useEffect(() => { supabase.rpc("portal_seen", { p_token: token }).then(() => {}, () => {}); }, [token]);
  const [accepting, setAccepting] = useState(false);
  // The client's picks on quotes with options: { [quote id]: [item ids] }, and the total for those picks (worked out by the server)
  const [picks, setPicks] = useState({});
  const [live, setLive] = useState({});
  const [reply, setReply] = useState(null); // { id, action: "review" | "decline", note, busy }
  // Nothing is picked for the client: the total starts from what's always included
  useEffect(() => {
    (d?.invoices || []).filter((i) => i.kind === "quote" && i.status === "sent" && hasOptions(i.items)).forEach((q) =>
      supabase.rpc("portal_quote_amount", { p_token: token, p_invoice: q.id, p_picks: [] }).then(({ data }) => { if (data != null) setLive((l) => (q.id in l ? l : { ...l, [q.id]: Number(data) })); }, () => {}));
  }, [d, token]);

  if (d === undefined) return <div className="loading">{tx("Loading…")}</div>;
  if (!d) return <div className="loading"><div className="empty"><b style={{ color: "var(--ink)" }}>{tx("This link isn't working")}</b><p>{tx("Ask your photographer or creative to send you a fresh link.")}</p></div></div>;

  const { project: p, client: c, studio: s } = d;
  const vals = values({ studio: s, client: c, project: { ...p, portal_token: token }, booking: d.booking });
  const quotes = d.invoices.filter((i) => i.kind === "quote" && i.status === "sent");
  const open0 = d.invoices.find((i) => i.status === "sent" && i.kind !== "quote");
  // Part paid: what's left is what they pay now
  const open = open0 && Number(open0.amount_paid) > 0 ? { ...open0, total: open0.amount, amount: balanceOf(open0) } : open0;
  const picksOf = (q) => picks[q.id] || [];
  const itemsOf = (q) => applyPicks(unpick(q.items), picksOf(q));
  const sendReply = async (q) => {
    const note = String(reply.note || "").trim();
    if (reply.action === "review" && !note) return toast(tx("Tell {name} what you'd like changed.", { name: s.name }));
    if (reply.action === "decline" && !window.confirm(tx("Decline quote #{number}? {name} will be told.", { number: q.number, name: s.name }))) return;
    setReply((r) => ({ ...r, busy: true }));
    const { data: ok, error } = await supabase.rpc("portal_quote_reply", { p_token: token, p_invoice: q.id, p_action: reply.action, p_note: note });
    if (error || !ok) { setReply((r) => ({ ...r, busy: false })); return toast(error?.message || tx("That didn't work. Please try again.")); }
    supabase.functions.invoke("send-email", { body: { kind: "quote_reply", token, invoice_id: q.id } }).catch(() => {});
    toast(reply.action === "decline" ? tx("Quote declined. We've let {name} know.", { name: s.name }) : tx("Sent. {name} will look at the pricing and get back to you.", { name: s.name }), true);
    setReply(null);
    await load();
  };
  const pick = async (q, it, on) => {
    const cur = picksOf(q).filter((id) => !(isChoice(it) && q.items.some((x) => x.id === id && isChoice(x) && x.group === it.group)) && id !== it.id);
    const next = on ? [...cur, it.id] : cur;
    setPicks((p) => ({ ...p, [q.id]: next }));
    const { data } = await supabase.rpc("portal_quote_amount", { p_token: token, p_invoice: q.id, p_picks: next });
    if (data != null) setLive((l) => ({ ...l, [q.id]: Number(data) }));
  };
  const acceptQuote = async (q) => {
    setAccepting(true);
    try {
      const withOptions = hasOptions(q.items);
      let { data: ok, error } = await supabase.rpc("portal_accept_quote_v2", { p_token: token, p_invoice: q.id, p_picks: picksOf(q) });
      // Before update 29 is run: plain quotes still work the old way
      if (error && !withOptions) ({ data: ok, error } = await supabase.rpc("portal_accept_quote", { p_token: token, p_invoice: q.id }));
      if (error || !ok) throw new Error(error?.message || tx("This quote can't be accepted any more. Please contact {name}.", { name: s.name }));
      supabase.functions.invoke("send-email", { body: { kind: "quote_accepted", token, invoice_id: q.id } }).catch(() => {});
      toast(tx("Quote accepted. Your date is booked! Your invoice is below."), true);
      await load();
    } catch (e) { toast(e.message); } finally { setAccepting(false); }
  };
  // The studio's own switched-on accounts that can take this invoice's currency
  const accts = Array.isArray(d.payments) ? d.payments : [];
  const acct = (prov) => accts.find((a) => a.provider === prov);
  const banks = accts.filter((a) => a.provider === "bank" && (!open || !a.details?.currency || a.details.currency === open.currency));
  const canTake = (prov) => !open || !PROVIDERS[prov].currencies || PROVIDERS[prov].currencies.includes(open.currency);
  const methods = [
    ["pay_paystack", "Paystack", tx("Card, bank, USSD"), "paystack"], ["pay_flutterwave", "Flutterwave", tx("Card, mobile money, bank"), "flutterwave"],
    ["pay_paypal", "PayPal", tx("PayPal or card"), "paypal"], ["pay_stripe", tx("Card"), "Visa, Mastercard, Apple Pay", "stripe"], ["pay_transfer", tx("Bank transfer"), tx("Pay from your bank app"), "bank"],
  ].filter((m) => s[m[0]] && (m[3] === "bank" ? true : acct(m[3]) && canTake(m[3])) && (!open?.methods?.length || open.methods.includes(m[3] === "bank" ? "transfer" : m[3])));
  const chosen = methods.some((m) => m[0] === method) ? method : methods[0]?.[0];
  const reportPaid = async (prov, reference) => {
    const { error } = await supabase.rpc("portal_report_payment_v2", { p_token: token, p_invoice: open.id, p_method: prov, p_reference: String(reference || "") });
    if (error) await supabase.rpc("portal_report_payment", { p_token: token, p_invoice: open.id });
    toast(tx("Payment received. Thank you! {name} will confirm it shortly.", { name: s.name }), true);
    load();
  };
  const payOnline = async (prov) => {
    setPaying(true);
    try {
      const a = acct(prov);
      const args = { key: a.public_key, inv: open, email: c.email, name: c.name, title: s.name };
      const reference = prov === "paystack" ? await payPaystack(args) : await payFlutterwave(args);
      await reportPaid(prov, reference);
    } catch (e) { if (e.message !== "closed") toast(e.message); } finally { setPaying(false); }
  };
  const needsContract = !!d.contract;
  const allSet = (!needsContract || p.contract_signed) && !open && !quotes.length;
  let step = 0;

  return (
    <div className="portal">
      <header className="portal-hero">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}><StudioLogo studio={s} /><div style={{ flex: 1 }}><b>{s.name}</b><p className="sub" style={{ fontSize: 13 }}>{tx(p.type)} · {fday(p.session_date)}</p></div><LangSwitch compact /></div>
        <h1 className="h-xl" style={{ marginTop: 16 }}>{tx("Hi {name}, here's everything for your {title}.", { name: first(c.name), title: p.title.toLowerCase() })}</h1>
        <p className="sub">{allSet ? tx("You're all set. We can't wait to see you!") : tx("A couple of quick steps and your date is locked in.")}</p>
      </header>
      <div className="portal-body">
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          {quotes.map((q) => (
            <section className="card quote-box" key={q.id}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}><h2 className="h-m">{tx("Your quote")}</h2>{q.review_at ? <Pill c="p-warning">{tx("Changes asked")}</Pill> : <Pill c="p-info">{tx("Waiting for you")}</Pill>}</div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}><span className="sub">{tx("Quote #{number} · valid until {date}", { number: q.number, date: fdate(q.due_date) })}</span><span className="num" style={{ fontFamily: "var(--font-display)", fontSize: 30, fontWeight: 700 }}>{fromTotal(q, itemsOf(q)) != null ? tx("From {amount}", { amount: money(fromTotal(q, itemsOf(q)), q.currency) }) : money(live[q.id] ?? q.amount, q.currency)}</span></div>
              {hasDiscount(q) && <p className="portal-discount">{discountPct(q) ? tx("{pct}% discount included", { pct: discountPct(q) }) : tx("{amount} discount included", { amount: money(Number(q.discount), q.currency) })}</p>}
              {Array.isArray(q.items) && <QuoteItems q={q} items={itemsOf(q)} onPick={(it, on) => pick(q, it, on)} />}
              {q.notes && <p className="sub" style={{ whiteSpace: "pre-line", fontSize: 14 }}>{q.notes}</p>}
              {q.review_at && <p className="sub" style={{ fontSize: 13 }}>{tx("You asked {name} to review the pricing. You can still accept this quote, or wait for an updated one.", { name: s.name })}</p>}
              <p className="sub" style={{ fontSize: 13 }}>{openGroups(itemsOf(q)).length ? tx("Choose a package above to accept.") : tx("Pick what you'd like, then accept to book your date.")}</p>
              {reply?.id === q.id ? (
                <div className="stack" style={{ gap: 10 }}>
                  <div className="field"><label htmlFor={`qr-${q.id}`}>{reply.action === "review" ? tx("What would you like {name} to look at?", { name: s.name }) : tx("Anything you'd like to tell {name}? (optional)", { name: s.name })}</label>
                    <textarea id={`qr-${q.id}`} rows={3} value={reply.note || ""} onChange={(e) => setReply((r) => ({ ...r, note: e.target.value }))} placeholder={reply.action === "review" ? tx("e.g. Could we do the Navy package with 10 photos instead of 15?") : ""} /></div>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <button type="button" className={reply.action === "decline" ? "btn btn-secondary" : "btn btn-primary"} style={reply.action === "decline" ? { color: "var(--danger)" } : undefined} disabled={reply.busy} onClick={() => sendReply(q)}>{reply.busy ? tx("Sending…") : reply.action === "review" ? tx("Send to {name}", { name: s.name }) : tx("Decline quote")}</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setReply(null)}>{tx("Cancel")}</button>
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                  <button className="btn btn-joy" disabled={accepting || openGroups(itemsOf(q)).length > 0} onClick={() => acceptQuote(q)}><Icon name="check" />{accepting ? tx("Booking…") : tx("Accept quote")}</button>
                  <button type="button" className="btn btn-secondary" onClick={() => setReply({ id: q.id, action: "review", note: "" })}>{tx("Review pricing")}</button>
                  <button type="button" className="btn btn-ghost" style={{ color: "var(--danger)" }} onClick={() => setReply({ id: q.id, action: "decline", note: "" })}>{tx("Decline")}</button>
                </div>
              )}
            </section>
          ))}

          {needsContract && <SignBlock title={tx("{v0}. Sign your contract", {
            v0: ++step
          })} done={p.contract_signed} doneText={tx("Signed. Thank you!")} text={fill(d.contract, vals)} signLabel={tx("Sign contract")}
            onSign={async (name) => { const { error } = await supabase.rpc("portal_sign_contract", { p_token: token, p_name: name }); if (error) throw error; toast(tx("Contract signed. Thank you!"), true); load(); }} />}

          {/* While there is only a quote, nothing about paying shows: that comes once they accept */}
          {(open || d.invoices.some((i) => i.kind !== "quote")) && <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}><h2 className="h-m">{++step}. {open ? tx("Pay {v0}", {
              v0: open.label.toLowerCase()
            }) : tx("Payments")}</h2>
              {open ? <Pill c={invState(open).c}>{invState(open).k}</Pill> : d.invoices.some((i) => i.kind !== "quote") ? <Pill c="p-success">{tx("Paid")}</Pill> : <Pill c="p-neutral">{tx("Nothing due")}</Pill>}</div>
            {open ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}><span className="sub">{tx("Invoice #")}{open.number}{" "}{tx("· due")}{" "}{fdate(open.due_date)}{open.total ? " · " + tx("{paid} of {total} paid", { paid: money(open0.amount_paid, open.currency), total: money(open.total, open.currency) }) : ""}</span><span className="num" style={{ fontFamily: "var(--font-display)", fontSize: 30, fontWeight: 700 }}>{money(open.amount, open.currency)}</span></div>
                {Array.isArray(open.items) && open.items.filter(counts).some((it) => it.name || it.description) && (
                  <ul className="portal-items">{open.items.filter(counts).filter((it) => it.name || it.description).map((it, i) => (
                    <li key={it.id || i}><div><b>{it.name}</b>{it.description && <p>{tidyBullets(it.description)}</p>}</div><span className="num">{money(Number(it.qty || 1) * Number(it.price || 0), open.currency)}</span></li>
                  ))}</ul>
                )}
                {open.payment_reported_at ? <p className="sub">{tx("Thanks! You told us you've paid.")}{" "}{s.name}{" "}{tx("will confirm shortly.")}</p> : (
                  <>
                    <div className="pay-opts" role="group" aria-label={tx("Payment method")}>{methods.map((m) => <button key={m[0]} className="pay-opt" aria-pressed={chosen === m[0]} onClick={() => setMethod(m[0])}><b>{m[1]}</b><span>{m[2]}</span></button>)}</div>
                    {chosen === "pay_transfer" ? (
                      <>
                        <div className="contract-text" style={{ whiteSpace: "pre-wrap" }}>{(banks.length ? banks.map((a) => bankText(a.details)).join("\n\n") : "") || s.bank_details || tx("{name} will share their bank details with you.", {
                          name: s.name
                        })}{tx("\nReference: Invoice {number}", {
                          number: open.number
                        })}</div>
                        <button className="btn btn-joy" style={{ alignSelf: "flex-start" }} onClick={async () => { const { error } = await supabase.rpc("portal_report_payment", { p_token: token, p_invoice: open.id }); if (error) return toast(error.message); toast(tx("Thanks! We've let them know."), true); load(); }}>{tx("I've made the transfer")}</button>
                      </>
                    ) : chosen === "pay_paypal" ? <PayPalBox key={open.id} acct={acct("paypal")} inv={open} onPaid={(r) => reportPaid("paypal", r)} />
                      : chosen === "pay_stripe" ? <p className="sub" style={{ fontSize: 13 }}>{tx("Card payments by Stripe are being set up. Please choose another way to pay for now.")}</p>
                      : <button className="btn btn-joy" style={{ alignSelf: "flex-start" }} disabled={paying} onClick={() => payOnline(chosen === "pay_paystack" ? "paystack" : "flutterwave")}>{paying ? tx("Opening…") : tx("Pay {amount} now", { amount: money(open.amount, open.currency) })}</button>}
                  </>
                )}
              </>
            ) : <p className="sub">{d.invoices.some((i) => i.kind !== "quote") ? tx("All paid. Thank you!") : quotes.length ? tx("Accept your quote above and your invoice appears here.") : tx("No payment due right now.")}</p>}
          </section>}

          {d.release && <SignBlock title={tx("{v0}. Model release (optional)", {
            v0: ++step
          })} done={p.release_signed} doneText={tx("Signed. Thank you for letting us share your photos!")} text={fill(d.release, vals)} signLabel={tx("Sign model release")}
            onSign={async (name) => { const { error } = await supabase.rpc("portal_sign_release", { p_token: token, p_name: name }); if (error) throw error; toast(tx("Model release signed. Thank you!"), true); load(); }} />}

          {sheet && <CallSheetView data={sheet} token={token} title={tx("{v0}. Your call sheet", { v0: ++step })} />}

          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}><h2 className="h-m">{++step}{tx(". Your gallery")}</h2><Pill c={d.gallery ? "p-success" : "p-neutral"}>{d.gallery ? tx("Ready") : tx("After the shoot")}</Pill></div>
            {d.gallery ? <p>{d.gallery.title}· {d.gallery.photo_count}{" "}{tx("photos. Your download link is on its way.")}</p>
              : <p className="sub">{tx(
              "Your photos land here after your session. We'll message you the moment they're ready."
            )}</p>}
          </section>
        </div>
        <aside style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <section className="card"><h2 className="h-m" style={{ marginBottom: 8 }}>{tx("Your session")}</h2>
            <div className="todo">
              <div className="todo-item"><span className="dot d-joy"><Icon name="calendar" /></span><div className="todo-text"><b>{fday(d.booking?.starts_at || p.session_date)}</b><span>{d.booking ? ftime(d.booking.starts_at) : tx("Time to be confirmed")}</span></div></div>
              <div className="todo-item"><span className="dot d-info"><Icon name="clock" /></span><div className="todo-text"><b>{d.booking?.location || tx("Location to be confirmed")}</b><span>{Number(p.amount) > 0 || !quotes.length ? <>{tx("Total")}{" "}{money(p.amount, p.currency)}</> : fromTotal(quotes[0], itemsOf(quotes[0])) != null ? tx("From {amount}", { amount: money(fromTotal(quotes[0], itemsOf(quotes[0])), quotes[0].currency) }) : <>{tx("Total")}{" "}{money(live[quotes[0].id] ?? quotes[0].amount, quotes[0].currency)}</>}</span></div></div>
            </div>
          </section>
          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 className="h-m">{tx("Questions?")}</h2><p className="sub" style={{ fontSize: 13 }}>{tx("Message")}{" "}{s.name}{" "}{tx("here.")}</p>
            <div className="field"><label htmlFor="portal-msg">{tx("Your message")}</label><textarea id="portal-msg" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={tx("Can I bring an extra outfit?")} /></div>
            <button className="btn btn-secondary" style={{ alignSelf: "flex-start" }} onClick={async () => {
              if (!msg.trim()) return toast(tx("Write a message first"));
              const { error } = await supabase.rpc("portal_send_message", { p_token: token, p_body: msg });
              if (error) return toast(error.message);
              setMsg(""); toast(tx("Message sent"));
            }}><Icon name="send" />{tx("Send")}</button>
          </section>
          {!s.branded && <p className="sub" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>{tx("Powered by")}{" "}<Mark dot="currentColor" style={{ width: 10, height: 14 }} />{" "}{tx("jovita")}</p>}
        </aside>
      </div>
    </div>
  );
}
