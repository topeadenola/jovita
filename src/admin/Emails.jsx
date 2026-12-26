// HQ › Emails: write a newsletter, choose who gets it, send it in batches, and see who opened and clicked (update 53).
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import Icon from "./Icon";
import { date } from "./util";

const DESIGNS = [["news", "Newsletter"], ["lagos", "Past students, Lagos"], ["abidjan", "Past students, Abidjan (French)"], ["ghana", "Past students, Ghana"], ["tanzania", "Past students, Tanzania"]];
const SUBJECT = { lagos: "It’s been a while", abidjan: "Ça fait longtemps", ghana: "It’s been a while", tanzania: "It’s been a while" };
const WHO = { all: "Everyone on Jovita", free: "Free plan", paid: "Pro and Studio" };
const whoName = (k) => WHO[k] || k.replace(/^list:/, "");
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
const people = (x) => `${x} ${x === 1 ? "person" : "people"}`;
const DAILY = 80; // Resend's free plan allows 100 emails a day, and Jovita's own emails need some of that

const SAMPLE = [
  { id: "a", subject: "Sample: December news", audience: "all", created_at: "2026-12-12", total: 118, sent: 118, waiting: 0, bounced: 2, opened: 83, clicked: 31, unsubscribed: 0 },
  { id: "b", subject: "Sample: Event Drop is here", audience: "paid", created_at: "2026-11-18", total: 120, sent: 80, waiting: 40, bounced: 1, opened: 48, clicked: 18, unsubscribed: 1 },
];
const SAMPLE_PEOPLE = [["Ama", "opened", 3, "https://app.getjovita.com/events"], ["Kemi", "opened", 1], ["Daniel", "opened", 2, "https://app.getjovita.com/"], ["Grace", "sent", 0], ["Femi", "bounced", 0]]
  .map(([n, s, o, l], i) => ({ id: i, first_name: n, email: `${n.toLowerCase()}@example.com`, status: s === "opened" ? "sent" : s, sent_at: "x", opened_at: o ? "x" : null, opens: o, clicked_at: l ? "x" : null, last_link: l }));

function state(p) {
  if (["bounced", "failed"].includes(p.status)) return ["p-bad", "Bounced"];
  if (p.status === "complained") return ["p-bad", "Marked as spam"];
  if (p.unsubscribed_at) return ["p-warn", "Unsubscribed"];
  if (p.opened_at) return ["p-good", "Opened"];
  if (p.status === "waiting") return ["p-info", "Waiting"];
  if (p.status === "skipped") return ["p-info", "Skipped"];
  return ["p-info", "Not opened"];
}

function Detail({ e, sample, onBack, onMore }) {
  const [rows, setRows] = useState(null);
  const [show, setShow] = useState("all");
  const [err, setErr] = useState("");
  useEffect(() => { (sample ? Promise.resolve(SAMPLE_PEOPLE) : api.newsletterPeople(e.id)).then(setRows).catch((x) => { setErr(x.message); setRows([]); }); }, [e.id, e.sent, sample]);
  const list = (rows || []).filter((p) => show === "all" || (show === "opened" ? p.opened_at : !p.opened_at && p.sent_at));
  const card = (label, value, foot, hero) => <div className={`card kpi${hero ? " hero" : ""}`}><span className="kpi-label">{label}</span><span className="kpi-value">{value}</span><div className="kpi-foot">{foot}</div></div>;
  return (
    <>
      <div className="page-head"><div><button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={onBack} style={{ marginBottom: 14 }}>← All emails</button>
        <h1 className="h-l">{e.subject}</h1><p className="sub">To {whoName(e.audience)}, {date(e.created_at)}</p></div>
        {e.waiting > 0 && <button type="button" className="a-btn a-btn-gold" onClick={() => onMore(e)}>Send to the next {Math.min(DAILY, e.waiting)}</button>}</div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
        {card("Sent", e.sent, e.waiting ? `${e.waiting} still waiting` : e.bounced ? `${e.bounced} bounced` : `of ${e.total}`)}
        {card("Opened", pct(e.opened, e.sent), people(e.opened), true)}
        {card("Clicked", pct(e.clicked, e.sent), people(e.clicked))}
        {card("Unsubscribed", e.unsubscribed, "won't be emailed again")}
      </div>
      <section className="card">
        <div className="card-head"><h2 className="h-m">Who saw it</h2><div className="row" style={{ gap: 6 }}>{[["all", "Everyone"], ["opened", "Opened"], ["not", "Not opened"]].map(([k, l]) => <button key={k} type="button" aria-pressed={show === k} className={`a-btn a-btn-sm ${show === k ? "a-btn-primary" : "a-btn-ghost"}`} onClick={() => setShow(k)}>{l}</button>)}</div></div>
        {err && <p className="err">{err}</p>}
        {rows === null ? <p className="sub">Loading…</p> : list.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{list.map((p) => { const [c, l] = state(p); return (
          <li key={p.id} style={{ flexWrap: "wrap" }}><b style={{ minWidth: 130 }}>{p.first_name || "No name"}</b><span className="sub">{p.email}</span>
            {p.last_link && <span className="sub" style={{ flex: "none", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.last_link}>Clicked {p.last_link.replace(/^https?:\/\//, "")}</span>}
            {p.opens > 1 && <span className="sub" style={{ flex: "none" }}>{p.opens} times</span>}<span className={`pill ${c}`}>{l}</span></li>); })}</ul>
          : <div className="empty"><b>Nobody here yet</b></div>}
        <p className="sub" style={{ fontSize: 13, marginTop: 14 }}>Opens are a guide: some mail apps open emails by themselves and others hide it. Clicks are more exact.</p>
      </section>
    </>
  );
}

export function Emails({ ctx }) {
  const { sample } = ctx;
  const blank = { audience: "all", design: "news", subject: "", preview: "", body: "Hi {first name},\n\n", button_text: "", button_url: "" };
  const [f, setF] = useState(blank);
  const [list, setList] = useState(null);
  const [aud, setAud] = useState([]);
  const [open, setOpen] = useState(null);
  const [review, setReview] = useState(null); // { more?: newsletter, count }
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const set = (k) => (x) => { const v = x.target.value; setReview(null); setOk(""); setErr(""); setF((o) => ({ ...o, [k]: v, ...(k === "design" && (!o.subject || Object.values(SUBJECT).includes(o.subject)) ? { subject: SUBJECT[v] || "" } : {}) })); };
  const load = useCallback(async () => {
    if (sample) { setList(SAMPLE); setAud([{ key: "all", count: 118 }, { key: "free", count: 90 }, { key: "paid", count: 28 }]); return; }
    try { const [l, a] = await Promise.all([api.newsletters(), api.newsletterAudiences()]); setList(l); setAud(a); }
    catch (x) { setList([]); setErr(/admin_newsletter|schema cache/i.test(x.message) ? "One step left: run update 53 in Supabase. Tests already work." : x.message); }
  }, [sample]);
  useEffect(() => { load(); }, [load]);

  const total = aud.find((a) => a.key === f.audience)?.count || 0;
  const news = f.design === "news";
  const act = async (name, body, done) => {
    if (sample) return setErr("Turn off sample data to send a real email.");
    setBusy(name); setErr(""); setOk("");
    try { done(await api.newsletter(body)); } catch (x) { setErr(x.message); } finally { setBusy(""); if (name !== "test") load(); }
  };
  const sendNow = () => act("send", review.more ? { action: "more", id: review.more.id, limit: review.count } : { action: "send", ...f, limit: review.count }, (r) => {
    setOk(`Sent to ${people(r.sent)}.`); if (!review.more) setF(blank); setReview(null);
  });
  const more = (e) => { setOpen(null); setErr(""); setOk(""); setReview({ more: e, count: Math.min(DAILY, e.waiting) }); };
  const current = open && list?.find((x) => x.id === open);
  if (current) return <Detail e={current} sample={sample} onBack={() => setOpen(null)} onMore={more} />;
  const max = review?.more ? review.more.waiting : total;

  return (
    <>
      <div className="page-head"><div><p className="eyebrow">Emails</p><h1 className="h-l" style={{ marginTop: 6 }}>Send a newsletter</h1><p className="sub">Write it once, send it to the right people, and see who opened it.</p></div></div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))" }}>
        <form className="card" onSubmit={(x) => { x.preventDefault(); if (review) return; setErr(""); setOk(""); if (!f.subject.trim()) return setErr("Add a subject."); if (!total) return setErr("There's nobody on that list yet."); setReview({ count: Math.min(DAILY, total) }); }} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 className="h-m">New email</h2>
          <div className="row">
            <div className="field" style={{ flex: "1 1 180px" }}><label htmlFor="et">Who gets it</label><select id="et" className="a-select" value={f.audience} onChange={set("audience")}>{(aud.length ? aud : [{ key: "all" }]).map((a) => <option key={a.key} value={a.key}>{whoName(a.key)}{a.count !== undefined ? ` (${a.count})` : ""}</option>)}</select></div>
            <div className="field" style={{ flex: "1 1 180px" }}><label htmlFor="ed">Design</label><select id="ed" className="a-select" value={f.design} onChange={set("design")}>{DESIGNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor="es">Subject</label><input id="es" className="a-input" maxLength={150} value={f.subject} onChange={set("subject")} placeholder="New in Jovita this month" /></div>
          <div className="field"><label htmlFor="ep">Preview line</label><input id="ep" className="a-input" maxLength={200} value={f.preview} onChange={set("preview")} placeholder="Three small things that save you time." /></div>
          {news ? <>
            <div className="field"><label htmlFor="eb">Message</label><textarea id="eb" className="a-textarea" rows={8} value={f.body} onChange={set("body")} /><span className="help">{"{first name}"} becomes each person's name. Leave an empty line between paragraphs.</span></div>
            <div className="row">
              <div className="field" style={{ flex: "1 1 140px" }}><label htmlFor="ek">Button (optional)</label><input id="ek" className="a-input" maxLength={40} value={f.button_text} onChange={set("button_text")} placeholder="Open Jovita" /></div>
              <div className="field" style={{ flex: "2 1 200px" }}><label htmlFor="eu">Button link</label><input id="eu" className="a-input" value={f.button_url} onChange={set("button_url")} placeholder="https://app.getjovita.com" /></div>
            </div>
          </> : <p className="sub" style={{ fontSize: 14 }}>This design already has its words and price. Send yourself a test to read it.</p>}
          {err && <p className="err" role="alert">{err}</p>}
          {ok && <p role="status" style={{ margin: 0, color: "var(--good)", fontSize: 14, fontWeight: 600 }}>{ok}</p>}
          {review ? (
            <div className="switch" style={{ flexDirection: "column", alignItems: "stretch" }}>
              <b>{review.more ? `Send “${review.more.subject}” to the next people?` : `Send “${f.subject}” to ${whoName(f.audience)}?`}</b>
              <div className="field"><label htmlFor="ec">How many to send now (of {max})</label><input id="ec" type="number" min={1} max={Math.min(100, max)} className="a-input" value={review.count} onChange={(x) => setReview({ ...review, count: x.target.value === "" ? "" : Math.max(1, Math.min(100, max, Math.floor(+x.target.value) || 1)) })} /><span className="help">Resend allows 100 emails a day. The rest wait here until you send them.</span></div>
              <div className="row" style={{ gap: 10 }}><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => setReview(null)}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy || !review.count} onClick={sendNow}>{busy === "send" ? "Sending…" : `Send to ${people(review.count || 0)}`}</button></div>
            </div>
          ) : (
            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => act("test", { action: "test", ...f }, (r) => setOk(`Test sent to ${r.to}.`))}><Icon name="eye" />{busy === "test" ? "Sending…" : "Send me a test"}</button>
              <button className="a-btn a-btn-gold" disabled={!!busy}>Review and send</button>
            </div>
          )}
        </form>
        <section className="card">
          <h2 className="h-m" style={{ marginBottom: 12 }}>Sent</h2>
          {list === null ? <p className="sub">Loading…</p> : list.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{list.map((x) => (
            <li key={x.id} style={{ flexWrap: "wrap" }}><div style={{ flex: "1 1 180px" }}><b>{x.subject}</b><p className="sub" style={{ fontSize: 13 }}>{whoName(x.audience)} · {date(x.created_at)}{x.waiting ? ` · ${x.waiting} waiting` : ""}</p></div>
              <span style={{ textAlign: "right", fontSize: 14 }}><b>{pct(x.opened, x.sent)}</b> opened<br /><b>{pct(x.clicked, x.sent)}</b> clicked</span>
              <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setOpen(x.id)}>See who</button></li>))}</ul>
            : <div className="empty"><b>No emails yet</b><span>The ones you send will show here, with who opened them.</span></div>}
        </section>
      </div>
    </>
  );
}
