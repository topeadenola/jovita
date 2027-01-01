// HQ › Emails: write a newsletter, choose who gets it, send it in batches, and see who opened and clicked (update 53).
import { DateTimeInput } from "../components/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import Icon from "./Icon";
import { ZONE, date, forInput, tomorrow, when } from "./util";
// The same code that builds the real email, so the preview is exactly what gets sent
import { STUDENTS, build, problem } from "../../supabase/functions/newsletter/build.ts";

const DESIGNS = [["news", "Newsletter"], ["lagos", "Past students, Lagos"], ["abuja", "Past students, Abuja"], ["abidjan", "Past students, Abidjan (French)"], ["ghana", "Past students, Ghana"], ["tanzania", "Past students, Tanzania"]];
const isStudents = (d) => !!STUDENTS[d];
// What you've typed is kept in this browser until it's sent, one copy per design
const DRAFT = "jhq-email-";
const blank = (design) => ({ design, id: "", subject: STUDENTS[design]?.subject || "", preview: "", body: "Hi {first name},\n\n", button_text: "", button_url: "", words: STUDENTS[design] ? structuredClone(STUDENTS[design].content) : null });
const draft = (design) => { try { const d = JSON.parse(localStorage.getItem(DRAFT + design)); if (d?.design === design) return { ...blank(design), ...d }; } catch { /* no draft */ } return blank(design); };
const keep = (f) => { try { localStorage.setItem(DRAFT + f.design, JSON.stringify({ ...f, audience: undefined })); } catch { /* private window */ } };
const drop = (design) => { try { localStorage.removeItem(DRAFT + design); } catch { /* private window */ } };
const toLetter = (f) => ({ audience: f.audience, design: f.design, subject: f.subject, preview: f.preview, body: f.words ? JSON.stringify(f.words) : f.body, button_text: f.words ? "" : f.button_text, button_url: f.words ? "" : f.button_url });
const WHO = { all: "Everyone on Jovita", free: "Free plan", paid: "Pro and Studio" };
const whoName = (k) => WHO[k] || k.replace(/^list:/, "");
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
const people = (x) => `${x} ${x === 1 ? "person" : "people"}`;
const DAILY = 80; // Resend's free plan allows 100 emails a day, and Jovita's own emails need some of that

const SAMPLE = [
  { id: "a", subject: "Sample: December news", audience: "all", created_at: "2026-12-12", total: 118, sent: 118, waiting: 0, bounced: 2, opened: 83, clicked: 31, unsubscribed: 0 },
  { id: "b", subject: "Sample: Event Drop is here", audience: "paid", created_at: "2026-11-18", total: 120, sent: 80, waiting: 40, bounced: 1, opened: 48, clicked: 18, unsubscribed: 1 },
];
const SAMPLE_DRAFTS = [
  { id: "d2", subject: "Ça fait longtemps", preview: "", body: "", design: "abidjan", audience: "list:Past students, Abidjan", button_text: "", button_url: "", status: "scheduled", send_at: "2027-01-06T09:00:00Z", note: "", newsletter_id: null, people: 100, sent: 0, updated_at: "2026-12-29T10:00:00Z" },
  { id: "d1", subject: "What's new in January", preview: "", body: "Hi {first name},\n\nHappy new year.", design: "news", audience: "all", button_text: "", button_url: "", status: "draft", send_at: null, note: "", newsletter_id: null, people: 118, sent: 0, updated_at: "2026-12-29T09:00:00Z" },
];
const PLAN = { draft: ["p-info", "Draft"], scheduled: ["p-good", "Scheduled"], sending: ["p-warn", "Sending"], failed: ["p-bad", "Didn't finish"] };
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

// The email as it will arrive, redrawn as you type. Nothing in it can run or open.
function Preview({ letter }) {
  const [phone, setPhone] = useState(true);
  const box = useRef(null);
  const [w, setW] = useState(500);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(box.current); return () => o.disconnect(); }, []);
  const html = useMemo(() => build(letter, letter.audience, "Ama", { click: (u) => u, unsub: "#", pixel: "" }).html.replace("<head>", "<head><base target=\"_blank\">"), [letter]);
  const width = phone ? 390 : 700, scale = Math.min(1, w / width);
  // Swap the words in place, so it doesn't flash or jump back to the top on every key press. Scripts stay blocked by the sandbox.
  const frame = useRef(null);
  useEffect(() => {
    const d = frame.current?.contentDocument; if (!d) return;
    if (d.querySelector("table")) d.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    else { d.open(); d.write(html); d.close(); }
  }, [html]);
  return (
    <section className="card" style={{ position: "sticky", top: 88 }}>
      <div className="card-head"><h2 className="h-m">Preview</h2><div className="row" style={{ gap: 6 }}>{[[true, "Phone"], [false, "Computer"]].map(([k, l]) => <button key={l} type="button" aria-pressed={phone === k} className={`a-btn a-btn-sm ${phone === k ? "a-btn-primary" : "a-btn-ghost"}`} onClick={() => setPhone(k)}>{l}</button>)}</div></div>
      <p style={{ margin: "0 0 12px", fontSize: 14 }}><b>{letter.subject.replace(/\{\s*first[ _]?name\s*\}/gi, "Ama") || "No subject yet"}</b>{letter.preview && <span className="sub"> {letter.preview}</span>}</p>
      <div ref={box} style={{ height: "clamp(360px, calc(100vh - 330px), 720px)", overflow: "hidden", border: "1px solid var(--line)", borderRadius: 14, background: "#fff" }}>
        <iframe title="Email preview" ref={frame} sandbox="allow-same-origin" style={{ display: "block", border: 0, width, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: "0 0", marginLeft: Math.max(0, (w - width * scale) / 2) }} />
      </div>
      <p className="sub" style={{ fontSize: 13, marginTop: 12 }}>“Ama” stands in for each person's name. Phones in dark mode recolour emails, so send yourself a test for that.</p>
    </section>
  );
}

// Every sentence of a past-student design
function Words({ w, set }) {
  const area = (id, label, value, rows, on, help) => <div className="field"><label htmlFor={id}>{label}</label><textarea id={id} className="a-textarea" rows={rows} style={{ minHeight: 0 }} value={value} onChange={(e) => on(e.target.value)} />{help && <span className="help">{help}</span>}</div>;
  const line = (id, label, value, on) => <div className="field"><label htmlFor={id}>{label}</label><input id={id} className="a-input" value={value} onChange={(e) => on(e.target.value)} /></div>;
  const item = (i, j, v) => set({ items: w.items.map((x, n) => (n === i ? x.map((y, m) => (m === j ? v : y)) : x)) });
  const group = { display: "flex", flexDirection: "column", gap: 14, borderTop: "1px solid var(--line)", paddingTop: 16 };
  return (
    <>
      {line("wh", "Big heading", w.h1, (v) => set({ h1: v }))}
      {area("wb", "Message", w.body, 9, (v) => set({ body: v }), "{first name} becomes each person's name. Leave an empty line between paragraphs. **Two stars** make words bold.")}
      <div style={group}>
        {line("wl", "Line above the list", w.lead, (v) => set({ lead: v }))}
        {w.items.map((x, i) => <div key={i} className="field"><label htmlFor={`wi${i}`}>Point {i + 1}</label><input id={`wi${i}`} className="a-input" value={x[0]} onChange={(e) => item(i, 0, e.target.value)} /><textarea aria-label={`Point ${i + 1}, details`} className="a-textarea" rows={2} style={{ minHeight: 0 }} value={x[1]} onChange={(e) => item(i, 1, e.target.value)} /></div>)}
      </div>
      <div style={group}>
        {line("wt", "Yellow box: small line", w.tag, (v) => set({ tag: v }))}
        {area("wo", "Yellow box: offer", w.h2, 2, (v) => set({ h2: v }))}
        {area("ws", "Yellow box: details", w.sub, 3, (v) => set({ sub: v }))}
        {area("wn", "Yellow box: steps", w.steps.join("\n"), 4, (v) => set({ steps: v.split("\n") }), "One step on each line.")}
        {line("wc", "Button words", w.cta, (v) => set({ cta: v }))}
      </div>
      <div style={group}>{area("we", "Closing line", w.end, 2, (v) => set({ end: v }), "Anything you leave empty is left out of the email.")}</div>
    </>
  );
}

// Pick the day and time, for a new email or one already waiting
function When({ title, count, at, setAt, busy, onCancel, onSave }) {
  const days = Math.ceil(count / DAILY);
  return (
    <div className="switch" style={{ flexDirection: "column", alignItems: "stretch", width: "100%" }}>
      <b>{title}</b>
      <div className="field"><label htmlFor="e-at">Day and time ({ZONE} time)</label><DateTimeInput id="e-at" inputClass="a-input" selectClass="a-select" min={forInput(Date.now())} value={at} onChange={(v) => setAt(v)} /></div>
      <p className="sub" style={{ margin: 0, fontSize: 14 }}>{days > 1 ? `HQ sends ${DAILY} a day, so ${people(count)} takes ${days} days.` : `It goes to ${people(count)}, 20 first and the rest a few minutes later.`} This computer can be off.</p>
      <div className="row" style={{ gap: 10 }}><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={onCancel}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy} onClick={onSave}>{busy === "plan" ? "Saving…" : "Schedule it"}</button></div>
    </div>
  );
}

export function Emails({ ctx }) {
  const { sample } = ctx;
  const [f, setF] = useState(() => ({ ...draft("news"), audience: "all" }));
  const [list, setList] = useState(null);
  const [aud, setAud] = useState([]);
  const [open, setOpen] = useState(null);
  const [review, setReview] = useState(null); // { more?: newsletter, count }
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [saved, setSaved] = useState(null); // drafts and scheduled ones; null before update 57
  const [kept, setKept] = useState(""); // the email as last saved, to know if anything changed
  const [plan, setPlan] = useState(null); // "new", or the waiting email whose time is changing
  const [at, setAt] = useState(tomorrow);
  const clear = () => { setPlan(null); setReview(null); setOk(""); setErr(""); };
  const change = (patch) => { clear(); const next = { ...f, ...patch }; setF(next); keep(next); };
  const set = (k) => (x) => change({ [k]: x.target.value });
  const pick = (x) => { clear(); setF({ ...draft(x.target.value), audience: f.audience }); };
  const letter = useMemo(() => toLetter(f), [f]);
  const load = useCallback(async () => {
    if (sample) { setSaved(SAMPLE_DRAFTS); setList(SAMPLE); setAud([{ key: "all", count: 118 }, { key: "free", count: 90 }, { key: "paid", count: 28 }]); return; }
    api.emailDrafts().then(setSaved);
    try { const [l, a] = await Promise.all([api.newsletters(), api.newsletterAudiences()]); setList(l); setAud(a); }
    catch (x) { setList([]); setErr(/admin_newsletter|schema cache/i.test(x.message) ? "One step left: run update 53 in Supabase. Tests already work." : x.message); }
  }, [sample]);
  useEffect(() => { load(); }, [load]);

  const total = aud.find((a) => a.key === f.audience)?.count || 0;
  const edited = JSON.stringify({ ...f, audience: 0 }) !== JSON.stringify({ ...blank(f.design), audience: 0 });
  const act = async (name, body, done) => {
    if (sample) return setErr("Turn off sample data to send a real email.");
    setBusy(name); setErr(""); setOk("");
    try { done(await api.newsletter(body)); } catch (x) { setErr(x.message); } finally { setBusy(""); if (name !== "test") load(); }
  };
  // Drafts. `mine` is the saved draft on screen, if it can still change.
  const mine = saved?.find((x) => x.id === f.id && x.status === "draft")?.id || null;
  const same = !!mine && JSON.stringify(letter) === kept;
  const run = async (name, fn) => { if (sample) return setErr("Turn off sample data to do this for real."); setBusy(name); setErr(""); setOk(""); try { setOk((await fn()) || ""); } catch (x) { setErr(x.message); } finally { setBusy(""); load(); } };
  const store = async () => { const id = await api.emailSave(mine, letter), next = { ...f, id }; setF(next); keep(next); setKept(JSON.stringify(letter)); return id; };
  const show = (x) => {
    let words = null; if (isStudents(x.design)) { words = blank(x.design).words; try { words = { ...words, ...JSON.parse(x.body) }; } catch { /* the original words */ } }
    const next = { ...blank(x.design), id: x.id, audience: x.audience, subject: x.subject, preview: x.preview, body: words ? "" : x.body, button_text: x.button_text, button_url: x.button_url, words };
    setPlan(null); setReview(null); setF(next); keep(next); setKept(JSON.stringify(toLetter(next))); window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const edit = (x) => {
    if (edited && !same && f.id !== x.id && !window.confirm("You haven't saved the email you're writing. Leave it?")) return;
    if (x.status === "draft") { clear(); return show(x); }
    if (window.confirm("Editing takes it off the schedule. Schedule it again when you're done.")) run("edit", async () => { await api.emailUnschedule(x.id); show(x); return "It's off the schedule while you edit it."; });
  };
  const planIt = () => run("plan", async () => {
    const t = new Date(at); if (!at || isNaN(t)) throw new Error("Choose a day and time.");
    await api.emailSchedule(plan === "new" ? await store() : plan.id, t.toISOString());
    if (plan === "new") { drop(f.design); setF({ ...blank(f.design), audience: f.audience }); setKept(""); }
    setPlan(null); return `Scheduled. It goes out ${when(t)}, ${ZONE} time.`;
  });
  const sendNow = () => act("send", review.more ? { action: "more", id: review.more.id, limit: review.count } : { action: "send", ...letter, limit: review.count }, (r) => {
    setOk(`Sent to ${people(r.sent)}.`); if (!review.more) { if (mine) api.emailDelete(mine).catch(() => {}); drop(f.design); setF({ ...blank(f.design), audience: f.audience }); } setReview(null);
  });
  const more = (e) => { setOpen(null); setErr(""); setOk(""); setReview({ more: e, count: Math.min(DAILY, e.waiting) }); };
  const current = open && list?.find((x) => x.id === open);
  if (current) return <Detail e={current} sample={sample} onBack={() => setOpen(null)} onMore={more} />;
  const max = review?.more ? review.more.waiting : total;

  return (
    <>
      <div className="page-head"><div><p className="eyebrow">Emails</p><h1 className="h-l" style={{ marginTop: 6 }}>Send a newsletter</h1><p className="sub">Write it once, send it to the right people, and see who opened it.</p></div></div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", alignItems: "start" }}>
        <form className="card" onSubmit={(x) => { x.preventDefault(); if (review || plan === "new") return; setPlan(null); setErr(""); setOk(""); const wrong = problem(letter, f.audience, true); if (wrong) return setErr(wrong); if (!total) return setErr("There's nobody on that list yet."); setReview({ count: Math.min(DAILY, total) }); }} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 className="h-m">New email</h2>
          <div className="row">
            <div className="field" style={{ flex: "1 1 180px" }}><label htmlFor="et">Who gets it</label><select id="et" className="a-select" value={f.audience} onChange={(x) => { clear(); setF({ ...f, audience: x.target.value }); }}>{(aud.length ? aud : [{ key: "all" }]).map((a) => <option key={a.key} value={a.key}>{whoName(a.key)}{a.count !== undefined ? ` (${a.count})` : ""}</option>)}</select></div>
            <div className="field" style={{ flex: "1 1 180px" }}><label htmlFor="ed">Design</label><select id="ed" className="a-select" value={f.design} onChange={pick}>{DESIGNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor="es">Subject</label><input id="es" className="a-input" maxLength={150} value={f.subject} onChange={set("subject")} placeholder="New in Jovita this month" /></div>
          <div className="field"><label htmlFor="ep">Preview line</label><input id="ep" className="a-input" maxLength={200} value={f.preview} onChange={set("preview")} placeholder="Three small things that save you time." /></div>
          {f.words ? <Words w={f.words} set={(p) => change({ words: { ...f.words, ...p } })} /> : <>
            <div className="field"><label htmlFor="eb">Message</label><textarea id="eb" className="a-textarea" rows={8} value={f.body} onChange={set("body")} /><span className="help">{"{first name}"} becomes each person's name. Leave an empty line between paragraphs. **Two stars** make words bold.</span></div>
            <div className="row">
              <div className="field" style={{ flex: "1 1 140px" }}><label htmlFor="ek">Button (optional)</label><input id="ek" className="a-input" maxLength={40} value={f.button_text} onChange={set("button_text")} placeholder="Open Jovita" /></div>
              <div className="field" style={{ flex: "2 1 200px" }}><label htmlFor="eu">Button link</label><input id="eu" className="a-input" value={f.button_url} onChange={set("button_url")} placeholder="https://app.getjovita.com" /></div>
            </div>
          </>}
          {err && <p className="err" role="alert">{err}</p>}
          {ok && <p role="status" style={{ margin: 0, color: "var(--good)", fontSize: 14, fontWeight: 600 }}>{ok}</p>}
          {plan === "new" ? <When title={`Schedule “${f.subject}” for ${whoName(f.audience)}?`} count={total} at={at} setAt={setAt} busy={busy} onCancel={() => setPlan(null)} onSave={planIt} />
          : review ? (
            <div className="switch" style={{ flexDirection: "column", alignItems: "stretch" }}>
              <b>{review.more ? `Send “${review.more.subject}” to the next people?` : `Send “${f.subject}” to ${whoName(f.audience)}?`}</b>
              <div className="field"><label htmlFor="ec">How many to send now (of {max})</label><input id="ec" type="number" min={1} max={Math.min(100, max)} className="a-input" value={review.count} onChange={(x) => setReview({ ...review, count: x.target.value === "" ? "" : Math.max(1, Math.min(100, max, Math.floor(+x.target.value) || 1)) })} /><span className="help">Resend allows 100 emails a day. The rest wait here until you send them.</span></div>
              <div className="row" style={{ gap: 10 }}><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => setReview(null)}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy || !review.count} onClick={sendNow}>{busy === "send" ? "Sending…" : `Send to ${people(review.count || 0)}`}</button></div>
            </div>
          ) : (
            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => act("test", { action: "test", ...letter }, (r) => setOk(`Test sent to ${r.to}.`))}><Icon name="eye" />{busy === "test" ? "Sending…" : "Send me a test"}</button>
              {saved && <button type="button" className="a-btn a-btn-ghost" disabled={!!busy || same} onClick={() => run("save", async () => { await store(); return "Saved in your drafts."; })}>{busy === "save" ? "Saving…" : same ? "Saved" : "Save draft"}</button>}
              {saved && <button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => { setErr(""); setOk(""); const wrong = problem(letter, f.audience, true); if (wrong) return setErr(wrong); if (!total) return setErr("There's nobody on that list yet."); setPlan("new"); }}><Icon name="clock" />Schedule</button>}
              <button className="a-btn a-btn-gold" disabled={!!busy}>Review and send</button>
              {edited && <button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => { if (!window.confirm(isStudents(f.design) ? "Undo your edits and go back to the original words?" : "Clear this email and start again?")) return; clear(); drop(f.design); setF({ ...blank(f.design), audience: f.audience }); }}>Start again</button>}
            </div>
          )}
        </form>
        <Preview letter={letter} />
      </div>
        {saved?.length > 0 && <section className="card">
          <h2 className="h-m" style={{ marginBottom: 12 }}>Drafts and scheduled</h2>
          <ul className="offer-list" style={{ marginTop: 0 }}>{saved.map((x) => { const [c, l] = PLAN[x.status], fresh = !x.newsletter_id && x.status !== "sending"; return (
            <li key={x.id} style={{ flexWrap: "wrap" }}><div style={{ flex: "1 1 240px" }}><b>{x.subject}</b><p className="sub" style={{ fontSize: 13 }}>{x.note || `${whoName(x.audience)} · ${people(x.people)}${x.status === "scheduled" ? ` · ${when(x.send_at)}, ${ZONE} time` : x.status === "sending" ? ` · ${x.sent} sent${x.next_at && new Date(x.next_at) - Date.now() > 36e5 ? `, the rest from ${when(x.next_at)}` : ""}` : ""}`}</p></div>
              <span className={`pill ${c}`}>{l}</span>
              {fresh && x.status !== "draft" && <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => { clear(); setAt(forInput(Math.max(Date.parse(x.send_at) || 0, Date.now() + 36e5))); setPlan(x); }}>Change time</button>}
              {fresh && <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => edit(x)}>Edit</button>}
              {x.status === "draft" ? <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => window.confirm(`Delete the draft “${x.subject}”? You can't get it back.`) && run("drop", async () => { await api.emailDelete(x.id); if (f.id === x.id) { drop(f.design); setF({ ...blank(f.design), audience: f.audience }); setKept(""); } return "Draft deleted."; })}>Delete</button>
                : <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => (x.status === "failed" || window.confirm(x.status === "sending" ? `Stop sending “${x.subject}”? People who already got it keep it.` : `Take “${x.subject}” off the schedule? It goes back to your drafts.`)) && run("cancel", async () => { await api.emailUnschedule(x.id); return x.status === "scheduled" ? "Off the schedule. It's back in your drafts." : ""; })}>{x.status === "sending" ? "Stop" : x.status === "failed" ? "Clear" : "Cancel"}</button>}
              {plan?.id === x.id && <When title="When should it go out?" count={x.people} at={at} setAt={setAt} busy={busy} onCancel={() => setPlan(null)} onSave={planIt} />}</li>); })}</ul>
        </section>}
        <section className="card">
          <h2 className="h-m" style={{ marginBottom: 12 }}>Sent</h2>
          {list === null ? <p className="sub">Loading…</p> : list.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{list.map((x) => (
            <li key={x.id} style={{ flexWrap: "wrap" }}><div style={{ flex: "1 1 180px" }}><b>{x.subject}</b><p className="sub" style={{ fontSize: 13 }}>{whoName(x.audience)} · {date(x.created_at)}{x.waiting ? ` · ${x.waiting} waiting` : ""}</p></div>
              <span style={{ textAlign: "right", fontSize: 14 }}><b>{pct(x.opened, x.sent)}</b> opened<br /><b>{pct(x.clicked, x.sent)}</b> clicked</span>
              <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setOpen(x.id)}>See who</button></li>))}</ul>
            : <div className="empty"><b>No emails yet</b><span>The ones you send will show here, with who opened them.</span></div>}
        </section>
    </>
  );
}
