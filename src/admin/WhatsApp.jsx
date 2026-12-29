// HQ › WhatsApp: write a message, get Meta's approval, send it to a list, read the replies (update 54).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import Icon from "./Icon";
import { ago, date } from "./util";
// The same rules the sender uses, so what HQ allows is what Meta gets
import { COUNTRIES, FOOTER, fill, people as readPeople, problem } from "../../supabase/functions/whatsapp/words.ts";

const TABS = [["send", "Send"], ["messages", "Messages"], ["replies", "Replies"], ["people", "People"]];
const STATE = { DRAFT: ["p-info", "Draft"], APPROVED: ["p-good", "Approved"], PENDING: ["p-warn", "Waiting for Meta"], IN_APPEAL: ["p-warn", "Waiting for Meta"], REJECTED: ["p-bad", "Not approved"], PAUSED: ["p-bad", "Paused by Meta"], DISABLED: ["p-bad", "Switched off by Meta"] };
const START = 20; // a small first send, so one bad message can't hurt the number
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
const count = (x) => `${x} ${x === 1 ? "person" : "people"}`;
const usd = (x) => `$${x.toFixed(2)}`;
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };
const BLANK = { id: "", name: "", body: "Hi {first name}, it's Tope from Jovita.\n\n", image: "", button_text: "", button_url: "", offer_code: "" };

const EMPTY = JSON.stringify(BLANK);
// Scheduling uses this computer's own clock, and says whose time that is
const ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone.split("/").pop().replace(/_/g, " "); } catch { return "your"; } })();
const when = (iso) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
const forInput = (x) => { const t = new Date(x); return new Date(t - t.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const tomorrow = () => { const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(10, 0, 0, 0); return forInput(t); };
const PLAN = { scheduled: ["p-info", "Scheduled"], sending: ["p-warn", "Sending now"], failed: ["p-bad", "Didn't finish"] };

const mins = (m) => new Date(Date.now() - m * 6e4).toISOString();
const SAMPLE = {
  used: 0, people: 234, optouts: 1,
  lists: [{ list: "Past students, Ghana", count: 39, cost: 0.88 }, { list: "Past students, Lagos", count: 107, cost: 6.63 }, { list: "Past students, Tanzania", count: 88, cost: 1.98 }],
  templates: [
    { id: "1", name: "Founding member offer", status: "APPROVED", reason: "", image: "sample", body: "Hi {first name}, it's Tope from Jovita. You came to my photography class.\n\nThe first 30 people get Pro for ₦10,000 a month, not ₦15,000. You keep that price for as long as you stay.\n\nUse the code *FOUNDING MEMBER*.", button_text: "Start free", button_url: "https://app.getjovita.com", offer_code: "FOUNDINGMEMBER" },
    { id: "4", name: "February workshop", status: "DRAFT", reason: "", image: "", body: "Hi {first name}, it's Tope from Jovita.\n\nI'm planning a free online class in February.", button_text: "", button_url: "" },
    { id: "2", name: "New year check-in", status: "PENDING", reason: "", image: "", body: "Happy new year, {first name}!\n\nWhat are you shooting first this year?", button_text: "", button_url: "" },
    { id: "3", name: "Last places left", status: "REJECTED", reason: "PROMOTIONAL", image: "", body: "Hurry!!! Only a few places left.", button_text: "", button_url: "" },
  ],
  broadcasts: [{ id: "a", name: "Founding member offer", list: "Past students, Ghana", created_at: "2027-01-06", total: 39, waiting: 19, sent: 20, delivered: 19, read: 15, failed: 1 }],
  scheduled: [{ id: "s1", template_id: "1", name: "Founding member offer", list: "Past students, Lagos", how_many: 107, send_at: "2027-01-05T09:00:00Z", status: "scheduled", note: "", broadcast_id: null }],
  threads: [{ phone: "233240000001", name: "Ama Mensah", body: "Is this for video too?", at: mins(12), fresh: 2 }, { phone: "2348030000002", name: "Daniel Smith", body: "Signed up, thank you!", at: mins(95), fresh: 0 }, { phone: "255710000003", name: "Grace Bello", body: "STOP", at: mins(1500), fresh: 0, stopped: true }],
};
const SAMPLE_CHAT = { 233240000001: [[0, "Founding member offer", 1], [1, "Hi Tope! I remember the class"], [1, "Is this for video too?"]], 2348030000002: [[0, "Founding member offer", 1], [1, "Signed up, thank you!"]], 255710000003: [[0, "Founding member offer", 1], [1, "STOP"]] };
const SAMPLE_WHO = [["Ama Mensah", "read"], ["Daniel Smith", "read"], ["Grace Bello", "delivered"], ["Kwame Boateng", "failed"], ["Neema Joseph", "waiting"]].map(([name, status], i) => ({ id: i, name, phone: `23324000000${i}`, status, error: status === "failed" ? "This number isn't on WhatsApp" : "" }));

function Bubble({ m }) {
  const words = fill(m.body, "Ama").split(/\*(.+?)\*/).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  return (
    <div style={{ maxWidth: 320, background: "#fff", borderRadius: "4px 16px 16px 16px", overflow: "hidden", boxShadow: "0 1px 3px rgba(38,20,51,.12)" }}>
      {m.image && (m.image === "sample" ? <div style={{ height: 150, background: "#E9DDFB" }} /> : <img src={m.image} alt="" style={{ display: "block", width: "100%", maxHeight: 200, objectFit: "cover" }} />)}
      <p style={{ margin: 0, padding: "12px 14px 4px", whiteSpace: "pre-wrap", fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>{words}</p>
      <p style={{ margin: 0, padding: "0 14px 10px", fontSize: 13, color: "var(--muted)" }}>{FOOTER}</p>
      {m.button_text && <p style={{ margin: 0, padding: 12, borderTop: "1px solid var(--line)", textAlign: "center", fontWeight: 600, fontSize: 15 }}>{m.button_text}</p>}
      {m.offer_code && <p style={{ margin: 0, padding: 12, borderTop: "1px solid var(--line)", textAlign: "center", fontWeight: 600, fontSize: 15 }}>Copy offer code</p>}
    </div>
  );
}
const Phone = ({ m, note }) => (
  <section className="card" style={{ position: "sticky", top: 88 }}>
    <div className="card-head"><h2 className="h-m">Preview</h2></div>
    <div style={{ background: "#F4EFFA", borderRadius: 14, padding: "20px 18px 28px", minHeight: 340 }}>
      <div className="row" style={{ marginBottom: 18 }}><span style={{ width: 38, height: 38, borderRadius: 99, background: "var(--marigold)", display: "grid", placeItems: "center", fontWeight: 700, color: "var(--plum)" }}>J</span><b>Jovita</b></div>
      {m ? <Bubble m={m} /> : <p className="sub">Your message will show here.</p>}
    </div>
    <p className="sub" style={{ fontSize: 13, marginTop: 12 }}>{note}</p>
  </section>
);
const two = { gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", alignItems: "start" };
const form = { display: "flex", flexDirection: "column", gap: 14 };
const Say = ({ err, ok }) => <>{err && <p className="err" role="alert">{err}</p>}{ok && <p role="status" style={{ margin: 0, color: "var(--good)", fontSize: 14, fontWeight: 600 }}>{ok}</p>}</>;
const Ask = ({ children }) => <div className="switch" style={{ flexDirection: "column", alignItems: "stretch" }}>{children}</div>;
// One thing at a time: runs a call, shows what happened, then reloads the page's numbers
function useAct({ sample, load }) {
  const [busy, setBusy] = useState(""), [err, setErr] = useState(""), [ok, setOk] = useState("");
  const clear = () => { setErr(""); setOk(""); };
  const act = async (name, fn) => {
    clear();
    if (sample) return setErr("Turn off sample data to do this for real.");
    setBusy(name);
    try { setOk((await fn()) || ""); } catch (x) { setErr(x.message); } finally { setBusy(""); load(); }
  };
  return { busy, err, ok, setErr, clear, act };
}

let chosen = ""; // the message picked with "Send or schedule"
function Send({ d, line, ctx, go }) {
  const { busy, err, ok, setErr, clear, act } = useAct(ctx);
  const ready = d.templates.filter((x) => x.status === "APPROVED");
  const [who, setWho] = useState(""), [id, setId] = useState(() => chosen), [n, setN] = useState(START), [ask, setAsk] = useState(null); // ask: "new", "test", "plan" or a started broadcast
  const [at, setAt] = useState(tomorrow), [plan, setPlan] = useState(null); // plan: the scheduled one being changed
  const [mine, setMine] = useState(() => store.get("jhq-wa-test", "+234 "));
  const [open, setOpen] = useState(null);
  const m = ready.find((x) => x.id === id) || ready[0], list = d.lists.find((x) => x.list === who) || d.lists[0];
  const left = Math.max(0, line.limit - d.used), more = ask?.id ? ask : null;
  const total = more ? more.waiting : list?.count || 0, max = Math.min(100, total, left);
  const now = Math.min(n || 0, max), price = more ? d.lists.find((x) => x.list === more.list) : list;
  const change = (f) => (e) => { f(e.target.value); if (ask !== "plan") setAsk(null); clear(); };
  // A scheduled one can go to the whole list, up to Meta's limit for one day
  const most = Math.min(total, line.limit), later = Math.min(n || 0, most);
  const open56 = Array.isArray(d.scheduled), begin = (x) => { clear(); setPlan(x || null); if (x) { setWho(x.list); setId(x.template_id); setN(x.how_many); setAt(forInput(Math.max(Date.parse(x.send_at), Date.now() + 36e5))); window.scrollTo({ top: 0, behavior: "smooth" }); } else setN(Math.min(list?.count || 0, line.limit)); setAsk("plan"); };
  const save = () => act("plan", async () => { const t = new Date(at); if (!at || isNaN(t)) throw new Error("Choose a day and time."); await api.waSchedule(plan?.id, m.id, list.list, later, t.toISOString()); setAsk(null); setPlan(null); setN(START); return `${plan ? "Changed" : "Scheduled"}. It goes out ${when(t)}, ${ZONE} time.`; });
  const send = () => act("send", async () => { const r = await api.wa(more ? { action: "more", id: more.id, limit: now } : { action: "send", template: m.id, list: list.list, limit: now }); setAsk(null); return [r.sent ? `Sent to ${count(r.sent)}.` : "", r.failed ? `${count(r.failed)} couldn't get it.` : "", r.note].filter(Boolean).join(" "); });
  const current = open && d.broadcasts.find((x) => x.id === open);
  if (current) return <Who b={current} sample={ctx.sample} onBack={() => setOpen(null)} />;
  return (
    <>
      <div className="grid" style={two}>
        <form className="card" style={form} onSubmit={(e) => { e.preventDefault(); clear(); if (ask) return; if (!m) return setErr("Write a message and get it approved first."); if (!total) return setErr("There's nobody on that list yet. Add them in People."); if (!left) return setErr("You've reached today's limit. Try again tomorrow."); setAsk("new"); }}>
          <h2 className="h-m">{ask === "plan" && plan ? "Change this broadcast" : "New broadcast"}</h2>
          <div className="field"><label htmlFor="ww">Who gets it</label><select id="ww" className="a-select" value={list?.list || ""} onChange={change(setWho)}>{d.lists.length ? d.lists.map((x) => <option key={x.list} value={x.list}>{x.list} ({x.count})</option>) : <option value="">No lists yet</option>}</select><span className="help">Anyone who replied STOP is left out. Meta asks that people agreed to hear from you, and slows the number down if they report it.</span></div>
          <div className="field"><label htmlFor="wm">Message</label><select id="wm" className="a-select" value={m?.id || ""} onChange={change(setId)}>{ready.length ? ready.map((x) => <option key={x.id} value={x.id}>{x.name}</option>) : <option value="">No approved messages yet</option>}</select><span className="help">Only messages Meta has approved show here.</span></div>
          <Say err={err} ok={ok} />
          {ask === "test" ? <Ask><div className="field"><label htmlFor="wt">Send a test to</label><input id="wt" type="tel" className="a-input" value={mine} onChange={(e) => setMine(e.target.value)} /><span className="help">Your own WhatsApp number, with its country code. It costs the same as one message.</span></div><div className="row"><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => setAsk(null)}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy} onClick={() => act("test", async () => { store.set("jhq-wa-test", mine); const r = await api.wa({ action: "test", template: m.id, phone: mine }); setAsk(null); return `Test sent to ${r.to}.`; })}>{busy === "test" ? "Sending…" : "Send the test"}</button></div></Ask>
            : ask === "plan" ? <Ask><b>{plan ? "Change when it goes out" : `Schedule “${m.name}” for ${list.list}?`}</b>
              <div className="row"><div className="field" style={{ flex: "2 1 200px" }}><label htmlFor="wa-at">Day and time ({ZONE} time)</label><input id="wa-at" type="datetime-local" className="a-input" min={forInput(Date.now())} value={at} onChange={(e) => { setAt(e.target.value); clear(); }} /></div><div className="field" style={{ flex: "1 1 120px" }}><label htmlFor="wa-many">How many (of {total})</label><input id="wa-many" type="number" className="a-input" min={1} max={most} value={n} onChange={(e) => setN(e.target.value === "" ? "" : Math.max(1, Math.floor(+e.target.value) || 1))} /></div></div>
              <div className="switch"><span>Cost, about</span><b>{usd(price?.count ? (price.cost / price.count) * later : 0)}</b></div>
              <p className="sub" style={{ margin: 0, fontSize: 14 }}>HQ sends the first {START}, checks they arrive, then sends the rest. You can change or cancel it any time before it starts, and this computer can be off.</p>
              <div className="row"><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => { setAsk(null); setPlan(null); setN(START); clear(); }}>{plan ? "Keep it as it was" : "Cancel"}</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy || !later} onClick={save}>{busy === "plan" ? "Saving…" : plan ? "Save the change" : "Schedule it"}</button></div></Ask>
            : ask ? <Ask><b>{more ? `Send “${more.name}” to the next people on ${more.list}?` : `Send “${m.name}” to ${list.list}?`}</b>
              <div className="field"><label htmlFor="wn">How many to send now (of {total})</label><input id="wn" type="number" className="a-input" min={1} max={max} value={n} onChange={(e) => setN(e.target.value === "" ? "" : Math.max(1, Math.floor(+e.target.value) || 1))} /><span className="help">Meta lets you reach {line.limit.toLocaleString("en-GB")} people a day, and you've used {d.used}. HQ sends up to 100 at a time. The rest wait here.</span></div>
              <div className="switch"><span>Cost, about</span><b>{usd(price?.count ? (price.cost / price.count) * now : 0)}</b></div>
              <p className="sub" style={{ margin: 0, fontSize: 14 }}>You can't take a WhatsApp message back once it's sent.</p>
              <div className="row"><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => setAsk(null)}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy || !now} onClick={send}>{busy === "send" ? "Sending…" : `Send to ${count(now)}`}</button></div></Ask>
            : <div className="row"><button type="button" className="a-btn a-btn-ghost" disabled={!m} onClick={() => { clear(); setAsk("test"); }}><Icon name="eye" />Send me a test</button>{open56 && <button type="button" className="a-btn a-btn-ghost" disabled={!m || !total} onClick={() => begin()}><Icon name="clock" />Schedule</button>}<button className="a-btn a-btn-gold">Review and send</button>{!ready.length && <button type="button" className="a-btn a-btn-ghost" onClick={() => go("messages")}>Write a message</button>}</div>}
        </form>
        <Phone m={m} note="“Ama” stands in for each person's name." />
      </div>
      {d.scheduled?.length > 0 && <section className="card">
        <h2 className="h-m" style={{ marginBottom: 12 }}>Scheduled</h2>
        <ul className="offer-list" style={{ marginTop: 0 }}>{d.scheduled.map((x) => { const [c, l] = PLAN[x.status] || PLAN.scheduled, fresh = !x.broadcast_id; return <li key={x.id} style={{ flexWrap: "wrap" }}><div style={{ flex: "1 1 240px" }}><b>{x.name}</b><p className="sub" style={{ fontSize: 13 }}>{x.note || `${x.list} · ${count(x.how_many)} · ${when(x.send_at)}, ${ZONE} time`}</p></div><span className={`pill ${c}`}>{l}</span>
          {fresh && x.status !== "sending" && <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => begin(x)}>Change</button>}
          <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => (x.status === "failed" || window.confirm(x.status === "sending" ? `Stop sending “${x.name}”? People who already got it keep it.` : `Cancel “${x.name}” to ${x.list}? Nobody will get it.`)) && act("cancel", async () => { await api.waUnschedule(x.id); if (plan?.id === x.id) { setPlan(null); setAsk(null); } return x.status === "failed" ? "" : x.status === "sending" ? "Stopped." : "Cancelled. Nobody will get it."; })}>{x.status === "failed" ? "Clear" : x.status === "sending" ? "Stop" : "Cancel"}</button></li>; })}</ul>
      </section>}
      <section className="card">
        <h2 className="h-m" style={{ marginBottom: 12 }}>Sent</h2>
        {d.broadcasts.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{d.broadcasts.map((x) => <li key={x.id} style={{ flexWrap: "wrap" }}><div style={{ flex: "1 1 200px" }}><b>{x.name}</b><p className="sub" style={{ fontSize: 13 }}>{x.list} · {date(x.created_at)} · {x.sent} sent{x.waiting ? ` · ${x.waiting} waiting` : ""}{x.failed ? ` · ${x.failed} didn't arrive` : ""}</p></div><span style={{ textAlign: "right", fontSize: 14 }}><b>{pct(x.delivered, x.sent)}</b> delivered<br /><b>{pct(x.read, x.sent)}</b> read</span>{x.waiting > 0 && <button type="button" className="a-btn a-btn-sm a-btn-gold" onClick={() => { clear(); setN(START); setAsk(x); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Send more</button>}<button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setOpen(x.id)}>See who</button></li>)}</ul>
          : <div className="empty"><b>No broadcasts yet</b><span>The ones you send will show here, with who read them.</span></div>}
      </section>
    </>
  );
}

const WHO = { read: ["p-good", "Read"], delivered: ["p-info", "Delivered"], sent: ["p-info", "Sent"], sending: ["p-info", "Sending"], waiting: ["p-info", "Waiting"], failed: ["p-bad", "Didn't arrive"], skipped: ["p-warn", "Opted out"] };
function Who({ b, sample, onBack }) {
  const [rows, setRows] = useState(null), [err, setErr] = useState("");
  useEffect(() => { (sample ? Promise.resolve(SAMPLE_WHO) : api.waPeople(b.id)).then(setRows).catch((x) => { setErr(x.message); setRows([]); }); }, [b.id, b.sent, sample]);
  return (
    <section className="card">
      <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={onBack} style={{ marginBottom: 14 }}>← All broadcasts</button>
      <h2 className="h-m">{b.name}</h2><p className="sub" style={{ marginBottom: 12 }}>To {b.list}, {date(b.created_at)}</p>
      {err && <p className="err">{err}</p>}
      {rows === null ? <p className="sub">Loading…</p> : <ul className="offer-list" style={{ marginTop: 0 }}>{rows.map((p) => { const [c, l] = WHO[p.status] || WHO.sent; return <li key={p.id} style={{ flexWrap: "wrap" }}><b style={{ minWidth: 140 }}>{p.name || "No name"}</b><span className="sub">+{p.phone}{p.error ? ` · ${p.error}` : ""}</span><span className={`pill ${c}`}>{l}</span></li>; })}</ul>}
      <p className="sub" style={{ fontSize: 13, marginTop: 14 }}>Some people turn read receipts off, so “Read” is a guide.</p>
    </section>
  );
}

function Messages({ d, ctx, go }) {
  const { busy, err, ok, setErr, clear, act } = useAct(ctx);
  const [f, setF] = useState(() => ({ ...BLANK, ...store.get("jhq-wa-draft", {}) })), [ask, setAsk] = useState(false);
  const [kept, setKept] = useState(() => store.get("jhq-wa-kept", EMPTY)); // the message as last saved, to know if anything changed
  const changed = JSON.stringify(f) !== kept, drafts = Array.isArray(d.scheduled); // drafts need update 56
  const load = (x) => { const y = { ...BLANK, ...x }; clear(); setAsk(false); setF(y); store.set("jhq-wa-draft", y); setKept(JSON.stringify(y)); store.set("jhq-wa-kept", JSON.stringify(y)); };
  const safe = () => !changed || window.confirm("You haven't saved the message you're writing. Leave it?");
  const file = useRef(null);
  const put = (x) => { clear(); setAsk(false); const y = { ...f, ...x }; setF(y); store.set("jhq-wa-draft", y); };
  const set = (k) => (e) => put({ [k]: e.target.value });
  const pick = (e) => { const x = e.target.files[0]; e.target.value = ""; if (!x) return; if (!/^image\/(jpeg|png)$/.test(x.type) || x.size > 5e6) return setErr("Use a JPG or PNG under 5 MB."); act("picture", async () => { put({ image: await api.waPicture(x) }); }); };
  const use = (x, same) => { if (!safe()) return; load({ id: same ? x.id : "", name: same ? x.name : `${x.name} copy`.slice(0, 80), body: x.body, image: x.image, button_text: x.button_text, button_url: x.button_url, offer_code: x.offer_code || "" }); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const save = () => act("save", async () => { if (!f.name.trim()) throw new Error("Give the message a name. Only you see it."); const id = await api.waSave(f.id, f); load({ ...f, id }); return "Saved as a draft. Only you can see it."; });
  const drop = (x) => window.confirm(`Delete the draft “${x.name}”? You can't get it back.`) && act("drop", async () => { await api.waDeleteDraft(x.id); if (f.id === x.id) load(BLANK); return "Draft deleted."; });
  return (
    <>
      <div className="grid" style={two}>
        <form className="card" style={form} onSubmit={(e) => { e.preventDefault(); clear(); const wrong = problem(f); if (wrong) return setErr(wrong); setAsk(true); }}>
          <div className="card-head" style={{ marginBottom: 0 }}><div><h2 className="h-m">{f.id ? "Edit your draft" : "Write a message"}</h2><p className="sub" style={{ fontSize: 14 }}>{drafts ? "Save it as often as you like. Meta checks it once, when you're ready." : "Meta checks every message before you can broadcast it."}</p></div>{f.id && <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => safe() && load(BLANK)}>New message</button>}</div>
          <div className="field"><label htmlFor="mn">Name, only you see this</label><input id="mn" className="a-input" maxLength={80} value={f.name} onChange={set("name")} placeholder="January news" /></div>
          <div className="field"><label htmlFor="mt">Message</label><textarea id="mt" className="a-textarea" rows={8} value={f.body} onChange={set("body")} /><span className="help">{"{first name}"} becomes each person's name. *Stars* make words bold. Say how they know you in the first line.</span></div>
          <div className="switch"><span><b>Picture at the top</b></span><button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => (f.image ? put({ image: "" }) : file.current.click())}>{busy === "picture" ? "Adding…" : f.image ? "Remove" : "Add picture"}</button><input ref={file} type="file" accept="image/jpeg,image/png" hidden onChange={pick} /></div>
          <div className="row"><div className="field" style={{ flex: "1 1 140px" }}><label htmlFor="mb">Button (optional)</label><input id="mb" className="a-input" maxLength={25} value={f.button_text} onChange={set("button_text")} placeholder="Open Jovita" /></div><div className="field" style={{ flex: "2 1 200px" }}><label htmlFor="mu">Button link</label><input id="mu" className="a-input" value={f.button_url} onChange={set("button_url")} placeholder="https://app.getjovita.com" /></div></div>
          {drafts && <div className="field"><label htmlFor="mc">Offer code (optional)</label><input id="mc" className="a-input" maxLength={20} autoComplete="off" spellCheck={false} value={f.offer_code} onChange={(e) => put({ offer_code: e.target.value.replace(/\s/g, "").toUpperCase() })} placeholder="FOUNDINGMEMBER" /><span className="help">Adds a “Copy offer code” button. Letters and numbers only.</span></div>}
          <Say err={err} ok={ok} />
          {ask ? <Ask><b>Send “{f.name}” to Meta?</b><p className="sub" style={{ margin: 0, fontSize: 14 }}>Only Meta sees it. Nobody on your lists gets anything. You can't change the words after this, but you can write a new one.</p><div className="row"><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => setAsk(false)}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy} onClick={() => act("approve", async () => { await api.wa({ action: "approve", ...f }); load(BLANK); return "Sent to Meta. Most answers come within a day."; })}>{busy === "approve" ? "Sending…" : "Send to Meta"}</button></div></Ask>
            : <div className="row">{drafts && <button type="button" className="a-btn a-btn-ghost" disabled={!!busy || (f.id ? !changed : JSON.stringify(f) === EMPTY)} onClick={save}>{busy === "save" ? "Saving…" : f.id && !changed ? "Saved" : "Save draft"}</button>}<button className="a-btn a-btn-gold" disabled={!!busy}>Send to Meta for approval</button></div>}
        </form>
        <Phone m={f} note={`“${FOOTER}” is always added.`} />
      </div>
      <section className="card">
        <h2 className="h-m" style={{ marginBottom: 12 }}>Your messages</h2>
        {d.templates.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{d.templates.map((x) => { const [c, l] = STATE[x.status] || ["p-info", x.status.toLowerCase().replace(/_/g, " ")]; return <li key={x.id} style={{ flexWrap: "wrap" }}><div style={{ flex: "1 1 240px" }}><b>{x.name}</b><p className="sub" style={{ fontSize: 13 }}>{x.reason ? `Meta's reason: ${x.reason.toLowerCase().replace(/_/g, " ")}. Reword it and send it again.` : x.body.split("\n")[0]}</p></div><span className={`pill ${c}`}>{l}</span>{x.status === "APPROVED" && <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => { chosen = x.id; go("send"); }}>Send or schedule</button>}{x.status === "DRAFT" || (drafts && x.status === "REJECTED") ? <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => use(x, true)}>Edit</button> : <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => use(x)}>Copy to new</button>}{x.status === "DRAFT" && <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => drop(x)}>Delete</button>}</li>; })}</ul>
          : <div className="empty"><b>No messages yet</b><span>Write one above. It shows here with Meta's answer.</span></div>}
      </section>
    </>
  );
}

function Replies({ d, ctx }) {
  const { busy, err, ok, clear, act } = useAct(ctx);
  const [id, setId] = useState(""), [chat, setChat] = useState(null), [text, setText] = useState("");
  const r = d.threads.find((x) => x.phone === id);
  const load = useCallback(async () => { if (!id) return; setChat(ctx.sample ? SAMPLE_CHAT[id].map(([incoming, body, template], i) => ({ id: i, incoming: !!incoming, template: !!template, body, wa_broadcasts: { wa_templates: { name: body } } })) : await api.waThread(id).catch(() => [])); }, [id, ctx.sample]);
  useEffect(() => { load(); }, [load, r?.at]);
  if (!d.threads.length) return <section className="card"><div className="empty"><b>No replies yet</b><span>When someone answers a broadcast, it shows here.</span></div></section>;
  const closed = r && Date.now() - Date.parse(r.at) > 864e5, name = r && (r.name || `+${r.phone}`);
  return (
    <div className="grid" style={two}>
      <section className="card">
        <h2 className="h-m" style={{ marginBottom: 12 }}>Replies</h2>
        <ul className="offer-list" style={{ marginTop: 0 }}>{d.threads.map((x) => <li key={x.phone} style={{ padding: 0, background: x.phone === id ? "var(--bg)" : undefined }}><button type="button" aria-pressed={x.phone === id} onClick={() => { clear(); setText(""); setChat(null); setId(x.phone); }} style={{ background: "none", border: 0, font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer", display: "flex", gap: 12, alignItems: "center", width: "100%", padding: "12px 14px" }}><span style={{ flex: 1, minWidth: 0 }}><b>{x.name || `+${x.phone}`}</b><span className="sub" style={{ display: "block", fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.body}</span></span>{x.stopped ? <span className="pill p-warn">Opted out</span> : x.fresh > 0 && x.phone !== id && <span className="pill p-good">New</span>}<span className="sub" style={{ flex: "none", fontSize: 13 }}>{ago(x.at)}</span></button></li>)}</ul>
      </section>
      <section className="card" style={form}>
        {!r ? <div className="empty"><b>Choose a reply to read it</b></div> : <>
          <div><h2 className="h-m">{name}</h2>{r.name && <p className="sub" style={{ fontSize: 14 }}>+{r.phone}</p>}</div>
          <div style={{ background: "#F4EFFA", borderRadius: 14, padding: 18, display: "flex", flexDirection: "column", gap: 10, minHeight: 240, maxHeight: 460, overflowY: "auto" }}>{chat === null ? <p className="sub">Loading…</p> : chat.map((x) => <span key={x.id} style={{ alignSelf: x.incoming ? "flex-start" : "flex-end", maxWidth: "80%", padding: "10px 14px", fontSize: 15, borderRadius: 14, whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: x.incoming ? "#fff" : "var(--plum)", color: x.incoming ? "inherit" : "#fff" }}>{x.template ? `You sent “${x.wa_broadcasts?.wa_templates?.name || "a test"}”` : x.body}</span>)}</div>
          <Say err={err} ok={ok} />
          {r.stopped ? <p className="sub" style={{ margin: 0, fontSize: 14 }}>They opted out, so they won't get any more messages.</p>
            : closed ? <p className="sub" style={{ margin: 0, fontSize: 14 }}>It's been more than 24 hours since they wrote, so WhatsApp won't let you reply here. You can still send them an approved message.</p>
            : <form style={form} onSubmit={(e) => { e.preventDefault(); act("reply", async () => { await api.wa({ action: "reply", phone: r.phone, text }); setText(""); await load(); return "Reply sent."; }); }}><div className="field"><label htmlFor="rt">Your reply</label><textarea id="rt" className="a-textarea" rows={3} style={{ minHeight: 0 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply" /><span className="help">You can reply for 24 hours after their last message. The first 1,000 replies each month are free.</span></div>
              <div className="row"><button className="a-btn a-btn-gold" disabled={!!busy || !text.trim()}>{busy === "reply" ? "Sending…" : "Reply"}</button><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => window.confirm(`Stop all messages to ${name}? They won't get broadcasts again.`) && act("out", async () => { await api.waOptOut(r.phone); return "They won't get any more messages."; })}>Opt them out</button></div></form>}
        </>}
      </section>
    </div>
  );
}

function People({ d, ctx }) {
  const { busy, err, ok, setErr, clear, act } = useAct(ctx);
  const [list, setList] = useState(""), [land, setLand] = useState("234"), [text, setText] = useState(""), [ask, setAsk] = useState(null);
  const [show, setShow] = useState(""), [rows, setRows] = useState([]), [out, setOut] = useState([]);
  const set = (f) => (e) => { f(e.target.value); setAsk(null); clear(); };
  useEffect(() => { if (!show || ctx.sample) { setRows(show ? SAMPLE_WHO : []); return; } Promise.all([api.waList(show), api.waOptouts()]).then(([a, b]) => { setRows(a); setOut(b); }).catch((x) => setErr(x.message)); }, [show, d.people, d.optouts, ctx.sample]); // eslint-disable-line react-hooks/exhaustive-deps
  const card = (l, v, f, hero) => <div className={`card kpi${hero ? " hero" : ""}`}><span className="kpi-label">{l}</span><span className="kpi-value">{v}</span><div className="kpi-foot">{f}</div></div>;
  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>{card("People", d.people, "you can message them", true)}{card("Lists", d.lists.length, "to choose from")}{card("Opted out", d.optouts, "never messaged again")}</div>
      <div className="grid" style={two}>
        <form className="card" style={form} onSubmit={(e) => { e.preventDefault(); clear(); if (ask) return; if (!list.trim()) return setErr("Give the list a name."); const r = readPeople(text, land); if (!r.ok.length) return setErr("No phone numbers found. Put one person on each line."); setAsk(r); }}>
          <div><h2 className="h-m">Add people</h2><p className="sub" style={{ fontSize: 14 }}>Adding someone doesn't message them.</p></div>
          <div className="row"><div className="field" style={{ flex: "2 1 200px" }}><label htmlFor="pl">List</label><input id="pl" className="a-input" list="wa-lists" maxLength={80} value={list} onChange={set(setList)} placeholder="Past students, Lagos" /><datalist id="wa-lists">{d.lists.map((x) => <option key={x.list} value={x.list} />)}</datalist></div><div className="field" style={{ flex: "1 1 140px" }}><label htmlFor="pc">Country</label><select id="pc" className="a-select" value={land} onChange={set(setLand)}>{COUNTRIES.map(([c, l]) => <option key={c} value={c}>{l} +{c}</option>)}</select></div></div>
          <div className="field"><label htmlFor="pp">People</label><textarea id="pp" className="a-textarea" rows={7} value={text} onChange={set(setText)} placeholder={"Ama Mensah, 0803 123 4567\nDaniel Smith, +234 805 123 4567"} /><span className="help">One person on each line. You can paste two columns straight from a sheet.</span></div>
          <Say err={err} ok={ok} />
          {ask ? <Ask><b>Add {count(ask.ok.length)} to “{list.trim()}”?</b>{ask.bad.length > 0 && <p className="sub" style={{ margin: 0, fontSize: 14, overflowWrap: "anywhere" }}>{ask.bad.length} {ask.bad.length === 1 ? "line doesn't" : "lines don't"} have a number we can use, so we'll skip {ask.bad.length === 1 ? "it" : "them"}: {ask.bad.slice(0, 5).join("; ")}{ask.bad.length > 5 ? "…" : ""}</p>}<div className="row"><button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => setAsk(null)}>Cancel</button><button type="button" className="a-btn a-btn-gold" disabled={!!busy} onClick={() => act("add", async () => { const n = await api.waAddPeople(list, ask.ok); setAsk(null); setText(""); return `${count(n)} added to ${list.trim()}.`; })}>{busy === "add" ? "Adding…" : "Add them"}</button></div></Ask>
            : <div className="row"><button className="a-btn a-btn-gold">Check and add</button></div>}
        </form>
        <section className="card">
          <div className="card-head"><h2 className="h-m">Your lists</h2></div>
          {d.lists.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{d.lists.map((x) => <li key={x.list}><b style={{ flex: 1 }}>{x.list}</b><span className="sub" style={{ flex: "none" }}>{x.count}</span><button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setShow(show === x.list ? "" : x.list)}>{show === x.list ? "Hide" : "See who"}</button></li>)}</ul> : <div className="empty"><b>No lists yet</b><span>Add your first people here.</span></div>}
        </section>
      </div>
      {show && <section className="card"><h2 className="h-m" style={{ marginBottom: 12 }}>{show}</h2><ul className="offer-list" style={{ marginTop: 0 }}>{rows.map((p) => <li key={p.phone} style={{ flexWrap: "wrap" }}><b style={{ minWidth: 140 }}>{p.name || "No name"}</b><span className="sub">+{p.phone}</span>{out.includes(p.phone) ? <span className="pill p-warn">Opted out</span> : <button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={!!busy} onClick={() => window.confirm(`Stop all messages to ${p.name || `+${p.phone}`}? They won't get broadcasts again.`) && act("out", async () => { await api.waOptOut(p.phone); return "They won't get any more messages."; })}>Opt out</button>}</li>)}</ul></section>}
    </>
  );
}

export function WhatsApp({ ctx: { sample } }) {
  const [tab, setTab] = useState("send"), [d, setD] = useState(null), [line, setLine] = useState(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (sample) { setD(SAMPLE); setErr(""); return; }
    try { setD(await api.whatsapp()); setErr(""); } catch (x) { setErr(/admin_whatsapp|schema cache/i.test(x.message) ? "One step left: run update 54 in Supabase." : x.message); }
  }, [sample]);
  // Meta's side: the number, today's limit, and its answers. Checked when the page opens and on Refresh.
  const sync = useCallback(async () => {
    if (sample) { setLine({ shown: "+44 7000 000000", status: "CONNECTED", limit: 250, replies: true }); return; }
    setBusy(true);
    try { setLine(await api.wa({ action: "sync" })); } catch (x) { setLine({ error: x.message, limit: 250 }); } finally { setBusy(false); }
  }, [sample]);
  const refresh = useCallback(async () => { await sync(); await load(); }, [sync, load]);
  useEffect(() => { load(); refresh(); }, [load, refresh]);
  // New replies show up by themselves while the page is open
  useEffect(() => { if (sample) return; const t = setInterval(() => document.visibilityState === "visible" && load(), 20000); return () => clearInterval(t); }, [sample, load]);
  const fresh = (d?.threads || []).filter((x) => x.fresh > 0 && !x.stopped).length, ctx = { sample, load }, limit = line || { limit: 250 };
  const connect = async () => { setBusy(true); try { await api.wa({ action: "connect" }); await sync(); } catch (x) { setLine({ ...line, note: x.message }); } finally { setBusy(false); } };
  return (
    <>
      <div className="page-head"><div><p className="eyebrow">WhatsApp</p><h1 className="h-l" style={{ marginTop: 6 }}>Send a WhatsApp broadcast</h1><p className="sub">Message your lists, see who read it, and answer what they reply.</p></div>
        <div className="row">{line?.shown && <span className={`pill ${line.status === "CONNECTED" ? "p-good" : "p-warn"}`}>{line.shown} {line.status === "CONNECTED" ? "connected" : "not connected"}</span>}<button type="button" className="a-btn a-btn-sm a-btn-ghost" disabled={busy} onClick={refresh}>{busy ? "Checking…" : "Refresh"}</button></div></div>
      {(err || line?.error) && <p className="err" role="alert">{err || line.error}</p>}
      {line && !line.error && line.replies !== true && <section className="card"><div className="card-head" style={{ marginBottom: 0 }}><div><h2 className="h-m">Replies aren't connected yet</h2><p className="sub">{line.note || (line.replies === null ? "Save the app secret in Supabase as WHATSAPP_APP_SECRET, then press Refresh. Until then you won't see replies, STOP or who read a message." : "Until you connect them you won't see replies, STOP or who read a message.")}</p></div>{line.replies === false && <button type="button" className="a-btn a-btn-gold" disabled={busy} onClick={connect}>Connect replies</button>}</div></section>}
      <div className="row" style={{ gap: 6 }}>{TABS.map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} className={`a-btn a-btn-sm ${tab === k ? "a-btn-primary" : "a-btn-ghost"}`} onClick={() => setTab(k)}>{l}{k === "replies" && fresh ? ` (${fresh})` : ""}</button>)}</div>
      {!d ? !err && <p className="sub">Loading…</p> : tab === "send" ? <Send d={d} line={limit} ctx={ctx} go={setTab} /> : tab === "messages" ? <Messages d={d} ctx={ctx} go={setTab} /> : tab === "replies" ? <Replies d={d} ctx={ctx} /> : <People d={d} ctx={ctx} />}
    </>
  );
}
