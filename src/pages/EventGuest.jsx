// Event Drop, guest side. Calm, mostly white, big text, one thing per screen.
//   /e/<event token>     sign up: hello → (selfie: permission → selfie) → where to send → done.   ?route=code starts on the no-selfie path.
//   /m/<guest token>     the guest's own photos (the emailed link), with "Delete my data"
import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import Jo from "../components/Jo";
import { callDrop } from "../lib/eventDrop";
import { mediaUrl } from "../lib/media";
import { thumbUrl } from "../components/GalleryEditor";
import { logoUrl } from "../components/StudioLogo";
import "../eventdrop.css";

// The selfie consent wording guests see. Change the wording → change the version, so each guest's record shows what they agreed to.
const CONSENT_VERSION = "selfie-2026-12-18";
const PRIVACY_EVENT_DROP = "https://getjovita.com/privacy/#event-drop";
const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// Country codes for WhatsApp numbers (Nigeria first). "Other" lets a guest type the full number with its +code.
const CC = [["234", "Nigeria +234"], ["44", "UK +44"], ["1", "US / Canada +1"], ["233", "Ghana +233"], ["254", "Kenya +254"], ["27", "South Africa +27"], ["", "Other (type +code)"]];
const fullNumber = (cc, raw) => {
  const t = String(raw || "").trim();
  if (!cc || /^(\+|00)/.test(t)) return t;
  return `+${cc}${t.replace(/\D/g, "").replace(/^0+/, "")}`;
};
// The studio's promo box (Order prints, website), sent by the event-drop function only when filled in. https:// links only.
// "Order prints" lets the guest pick which of their own photos to print; the studio then contacts them about payment and delivery.
const safeLink = (v) => (/^https:\/\/[^\s"'<>]+$/i.test(String(v || "")) ? v : "");
function Promo({ p, studio, onOrder, ordered }) {
  const prints = !!p?.prints, site = safeLink(p?.website), price = String(p?.prints_price || "").slice(0, 40);
  if (!prints && !site) return null;
  return (
    <section className="ed-promo" aria-labelledby="ed-promo-h">
      <h2 id="ed-promo-h">{prints ? "Love these? Get them printed." : `More from ${studio}`}</h2>
      <p>{prints ? <>{studio} can print your photos{price ? <>: <b>{price}</b></> : null}. Pick the ones you want and {studio} will contact you about payment and delivery.</> : `See more of ${studio}'s work.`}</p>
      {prints && ordered > 0 && <p className="ed-promo-sent">You've sent {ordered === 1 ? "a print order" : `${ordered} print orders`}. {studio} will be in touch.</p>}
      <div className="ed-promo-act">
        {prints && <button type="button" className="ed-btn" onClick={onOrder}>{ordered > 0 ? "Order more prints" : "Order prints"}</button>}
        {site && <a className={`ed-btn${prints ? " ed-btn-2" : ""}`} href={site} target="_blank" rel="noopener noreferrer">Visit our website</a>}
      </div>
    </section>
  );
}

// Picking photos to print: tap a photo to add it, then choose how many of each
function PrintOrder({ photos, d, token, onClose, onSent }) {
  const [qty, setQty] = useState({}); // photo id → number of prints
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const box = useRef(null);
  useEffect(() => { box.current?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); }, []);
  const set = (id, n) => setQty((q) => { const v = { ...q }; if (n > 0) v[id] = Math.min(20, n); else delete v[id]; return v; });
  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const picked = Object.keys(qty).length;
  const send = async () => {
    if (!total) return setProblem("Tap the photos you'd like printed.");
    setBusy(true); setProblem("");
    try {
      await callDrop("order_prints", { guest: token, items: Object.entries(qty).map(([photo_id, n]) => ({ photo_id, qty: n })), note });
      onSent(total);
    } catch (e) { setProblem(e.message); setBusy(false); }
  };
  const price = String(d.promo?.prints_price || "").slice(0, 40);
  return (
    <section className="ed-order" ref={box} aria-labelledby="ed-order-h">
      <h2 id="ed-order-h">Which photos would you like printed?</h2>
      <p className="ed-quiet">Tap a photo to add it, then choose how many.{price ? <> {d.studio}: <b>{price}</b>.</> : null}</p>
      <div className="ed-order-grid">{photos.map((x, i) => { const n = qty[x.id] || 0; return (
        <div key={x.id} className={`ed-order-item${n ? " on" : ""}`}>
          <button type="button" className="ed-order-pic" aria-pressed={!!n} aria-label={n ? `Photo ${i + 1}: ${n} ${n === 1 ? "print" : "prints"}. Tap to remove` : `Add photo ${i + 1}`} onClick={() => set(x.id, n ? 0 : 1)}>
            <img src={thumbUrl(x.path)} alt="" loading="lazy" onError={(e) => { if (!e.currentTarget.dataset.full) { e.currentTarget.dataset.full = 1; e.currentTarget.src = mediaUrl(x.path); } }} />
            {n > 0 && <span className="ed-order-tick" aria-hidden="true">✓</span>}
          </button>
          {n > 0 && <div className="ed-order-qty">
            <button type="button" aria-label={`One fewer of photo ${i + 1}`} onClick={() => set(x.id, n - 1)}>−</button>
            <b aria-live="polite">{n}</b>
            <button type="button" aria-label={`One more of photo ${i + 1}`} disabled={n >= 20} onClick={() => set(x.id, n + 1)}>+</button>
          </div>}
        </div>); })}</div>
      <label className="ed-order-note">Sizes, or anything else for {d.studio} <span>(optional)</span>
        <textarea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. two 8x10 and one A4" />
      </label>
      {problem && <p className="ed-problem" role="alert">{problem}</p>}
      <button type="button" className="ed-btn" disabled={busy} onClick={send}>{busy ? "Sending…" : total ? `Send print order · ${total} ${total === 1 ? "print" : "prints"}${picked > 1 ? ` of ${picked} photos` : ""}` : "Send print order"}</button>
      <p className="ed-quiet">Nothing to pay now. {d.studio} will contact you to arrange payment and delivery.</p>
      <button type="button" className="ed-link" onClick={onClose}>Not now</button>
    </section>
  );
}
const fday = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "");

// Jo talks: the words type themselves out (all at once if the phone asks for less motion)
function Say({ text, big }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (reduced()) { setN(text.length); return; }
    setN(0);
    const t = setInterval(() => setN((v) => (v >= text.length ? (clearInterval(t), v) : v + 1)), 28);
    return () => clearInterval(t);
  }, [text]);
  return (
    <div className={`ed-say${big ? " big" : ""}`} aria-live="polite">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">{text.slice(0, n)}</span>
    </div>
  );
}

function useBigText() {
  const [big, setBig] = useState(() => { try { return localStorage.getItem("jovita-guest-big") === "1"; } catch { return false; } });
  const flip = () => setBig((v) => { try { localStorage.setItem("jovita-guest-big", v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  return [big, flip];
}

function Top({ studio, title, logo, big, flipBig }) {
  return (
    <header className="ed-top">
      <div className="ed-top-name">
        {logo ? <img src={logoUrl(logo)} alt="" /> : null}
        <div><b>{studio}</b><span>{title}</span></div>
      </div>
      <button type="button" className={`ed-aa${big ? " on" : ""}`} aria-pressed={big} onClick={flipBig}>Aa {big ? "Larger on" : "Larger text"}</button>
    </header>
  );
}

// Make the selfie small (about 900px) before it leaves the phone. It is only used to find the guest's face, never saved.
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL("image/jpeg", 0.85);
}

export function EventJoin() {
  const { token } = useParams();
  const [sp] = useSearchParams();
  const [big, flipBig] = useBigText();
  const [ev, setEv] = useState(null);
  const [err, setErr] = useState("");
  // steps: hello, selfie, consent, shot, details, code, done
  const [step, setStep] = useState("hello");
  const [route, setRoute] = useState(sp.get("route") === "code" ? "code" : "selfie");
  const [consent, setConsent] = useState(false);
  const [shot, setShot] = useState(null); // { url, data }
  const [form, setForm] = useState({ first: "", email: "", wa: "", cc: "234", channel: "email" });
  const viaWa = form.channel === "whatsapp";
  const sendTo = viaWa ? fullNumber(form.cc, form.wa) : form.email.trim();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [me, setMe] = useState(null); // { view_token, code }
  const pick = useRef(null);

  useEffect(() => {
    callDrop("info", { token }).then((d) => { setEv(d); if (!d.faces) setRoute("code"); }).catch((e) => setErr(e.message));
  }, [token]);
  useEffect(() => { document.title = ev ? `${ev.studio} · ${ev.title}` : "Your photos"; }, [ev]);
  useEffect(() => { window.scrollTo(0, 0); setProblem(""); }, [step]);

  if (err) return <div className={`ed${big ? " big" : ""}`}><main className="ed-body center"><Jo mood="oops" size={140} /><Say big={big} text={err} /></main></div>;
  if (!ev) return <div className="ed"><main className="ed-body center"><Jo mood="hello" size={120} /><p className="ed-quiet">Loading…</p></main></div>;
  if (!ev.open) return <div className={`ed${big ? " big" : ""}`}><Top studio={ev.studio} title={ev.title} logo={ev.logo_path} big={big} flipBig={flipBig} /><main className="ed-body center"><Jo mood="sleep" size={140} /><Say big={big} text="Sign-ups for this event have closed. If you already signed up, your photos are on their way." /></main></div>;

  const noSelfie = () => { setRoute("code"); setConsent(false); setStep("details"); };
  const onPick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try { const data = await shrink(f); setShot({ url: data, data }); setStep("shot"); }
    catch { setProblem("That photo didn't open. Please try again."); }
  };
  const openCamera = () => pick.current?.click();

  // Sign up, then (selfie route) send the selfie for matching
  const submit = async (e) => {
    e.preventDefault();
    if (!form.first.trim()) return setProblem("Please type your first name.");
    if (!viaWa && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) return setProblem("Please check your email address.");
    if (viaWa && !form.cc && !/^(\+|00)/.test(form.wa.trim())) return setProblem("Please start your number with + and your country code.");
    if (viaWa && !/^\+?\d{8,15}$/.test(sendTo.replace(/[\s()-]/g, "").replace(/^00/, "+"))) return setProblem("Please check your WhatsApp number.");
    setBusy(true); setProblem("");
    try {
      let m = me;
      if (!m) { m = await callDrop("join", { token, first_name: form.first.trim(), channel: form.channel, email: viaWa ? "" : form.email.trim(), whatsapp: viaWa ? sendTo : "", route, consent: route === "selfie" && consent, consent_version: route === "selfie" && consent ? CONSENT_VERSION : undefined }); setMe(m); }
      if (m.route === "selfie" && shot) {
        let r;
        try { r = await callDrop("selfie", { guest: m.view_token, image: shot.data }); }
        catch (x) { setShot(null); setBusy(false); setProblem(x.message); setStep("selfie"); return; }
        // Face matching is down: the server switched this guest to a guest code, so show it
        if (r?.fallback === "code") { setRoute("code"); setStep("code"); setBusy(false); return; }
        setStep("done");
      } else { setRoute("code"); setStep("code"); }
    } catch (x) { setProblem(x.message); }
    setBusy(false);
  };
  // After a failed selfie the guest is already signed up: just send the new one
  const resend = async () => {
    setBusy(true); setProblem("");
    try { const r = await callDrop("selfie", { guest: me.view_token, image: shot.data }); if (r?.fallback === "code") { setRoute("code"); setStep("code"); } else setStep("done"); }
    catch (x) { setShot(null); setProblem(x.message); setStep("selfie"); }
    setBusy(false);
  };

  const words = {
    hello: ev.faces ? "Hi, I'm Jo! I'm here to make sure your photos from today reach you as soon as they're ready." : "Hi, I'm Jo! Tell me where to send your photos from today, and I'll get them to you.",
    selfie: problem || "Great! With a selfie, your photos arrive in about 20 minutes. Tap the yellow button to start.",
    consent: "Great! With a selfie, your photos arrive in about 20 minutes. Tap the yellow button to start.",
    shot: "Got it! Happy with this one?",
    details: route === "code" ? "No problem! Without a selfie, your photos arrive in about 45 minutes, because our team matches them by hand." : "Where should I send your photos?",
    code: shot ? "The selfie didn't work this time, so here's your guest code instead. Show it to the photographer before your photo." : "Here's your guest code. Show it to the photographer before your photo.",
    done: route === "code" ? `Thank you so much! Your photos are coming by ${viaWa ? "WhatsApp" : "email"} in about 45 minutes.` : `Thank you so much! Your photos are coming by ${viaWa ? "WhatsApp" : "email"} in about 20 minutes.`,
  }[step];

  return (
    <div className={`ed${big ? " big" : ""}`}>
      <Top studio={ev.studio} title={ev.title} logo={ev.logo_path} big={big} flipBig={flipBig} />
      <input ref={pick} type="file" accept="image/*" capture="user" hidden onChange={onPick} />

      {step === "hello" && (
        <main className="ed-body hello">
          <Say big={big} text={words} />
          <div className="ed-jo-tail" aria-hidden="true" />
          <Jo mood="hello" size={170} />
          <div className="ed-actions">
            {ev.faces
              ? <><button type="button" className="ed-btn" onClick={() => setStep(route === "code" ? "details" : "selfie")}>{route === "code" ? "Get my photos" : "Get my photos with a selfie"}<small>{route === "code" ? "With a guest code · about 45 minutes" : "About 20 minutes"}</small></button>
                {route !== "code" && <button type="button" className="ed-btn ed-btn-2" onClick={noSelfie}>No selfie, give me a guest code<small>About 45 minutes</small></button>}</>
              : <button type="button" className="ed-btn" onClick={noSelfie}>Get my photos<small>With a guest code · about 45 minutes</small></button>}
          </div>
        </main>
      )}

      {(step === "selfie" || step === "consent") && (
        <main className="ed-body">
          <div className="ed-row"><Jo mood={problem ? "oops" : "hello"} size={72} /><Say big={big} text={words} /></div>
          <div className="ed-center-stack">
            <button type="button" className="ed-shutter" aria-label="Tap to take your selfie" onClick={() => (consent ? openCamera() : setStep("consent"))}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="4" /></svg>
            </button>
            <p className="ed-h">Tap to take your selfie</p>
          </div>
          <button type="button" className="ed-link" onClick={noSelfie}>I'd rather not take a selfie</button>
        </main>
      )}

      {step === "consent" && (
        <div className="ed-scrim" onMouseDown={(e) => e.target === e.currentTarget && setStep("selfie")}>
          <div className="ed-sheet" role="dialog" aria-modal="true" aria-labelledby="ed-consent-h">
            <h2 id="ed-consent-h" className="ed-h">Find your photos with a selfie</h2>
            <p>We'll compare your selfie with this event's photos to find the ones you're in. This uses face recognition. <b>Your selfie is deleted once we send your link, and always within 24 hours.</b> We won't use it for anything else.</p>
            <button type="button" className="ed-btn" onClick={() => { setConsent(true); setStep("selfie"); openCamera(); }}>Yes, use my selfie</button>
            <button type="button" className="ed-link" onClick={noSelfie}>No thanks, use a guest code</button>
            <p className="ed-quiet">Under 18? Ask a parent or guardian to do this with you. <a href={PRIVACY_EVENT_DROP} target="_blank" rel="noopener noreferrer">How Event Drop uses your selfie</a></p>
          </div>
        </div>
      )}

      {step === "shot" && shot && (
        <main className="ed-body">
          <div className="ed-row"><Jo mood="hello" size={72} /><Say big={big} text={words} /></div>
          <div className="ed-shot"><img src={shot.url} alt="Your selfie" /></div>
          <div className="ed-actions two">
            <button type="button" className="ed-btn ed-btn-2" onClick={() => { setShot(null); openCamera(); }}>Retake</button>
            <button type="button" className="ed-btn" disabled={busy} onClick={() => (me ? resend() : setStep("details"))}>{busy ? "Sending…" : "Use this photo"}</button>
          </div>
          {problem && <p className="ed-problem" role="alert">{problem}</p>}
        </main>
      )}

      {step === "details" && (
        <main className="ed-body">
          <div className="ed-row"><Jo mood={route === "code" ? "think" : "hello"} size={72} /><Say big={big} text={words} /></div>
          <form className="ed-form" onSubmit={submit} noValidate>
            <label>Your first name<input autoComplete="given-name" value={form.first} onChange={(e) => setForm({ ...form, first: e.target.value })} maxLength={60} /></label>
            <fieldset className="ed-choice">
              <legend>Send my photos by</legend>
              <div>
                <button type="button" aria-pressed={!viaWa} onClick={() => setForm({ ...form, channel: "email" })}>Email</button>
                <button type="button" aria-pressed={viaWa} onClick={() => setForm({ ...form, channel: "whatsapp" })}>WhatsApp</button>
              </div>
            </fieldset>
            {viaWa
              ? <div className="ed-wa">
                  <label>Country<select value={form.cc} onChange={(e) => setForm({ ...form, cc: e.target.value })}>{CC.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select></label>
                  <label>Your WhatsApp number<input type="tel" inputMode="tel" autoComplete="tel" placeholder={form.cc ? "0801 234 5678" : "+234 801 234 5678"} value={form.wa} onChange={(e) => setForm({ ...form, wa: e.target.value })} maxLength={24} /></label>
                </div>
              : <label>Your email address<input type="email" inputMode="email" autoComplete="email" placeholder="name@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={200} /></label>}
            <p className="ed-quiet">Only used to send your photos. No marketing.</p>
            {problem && <p className="ed-problem" role="alert">{problem}</p>}
            <button className="ed-btn" disabled={busy}>{busy ? "One moment…" : "Send my photos here"}</button>
          </form>
        </main>
      )}

      {step === "code" && me && (
        <main className="ed-body">
          <div className="ed-row"><Jo mood="paid" size={72} /><Say big={big} text={words} /></div>
          <div className="ed-code"><span>Your guest code</span><b>{me.code}</b><span>Show this to the photographer before your photo</span></div>
          <p className="ed-quiet">We'll send your photos {viaWa ? "on WhatsApp" : "by email"} to <b>{sendTo}</b>. You can close this page once your photo is taken.</p>
          <button type="button" className="ed-btn" onClick={() => setStep("done")}>Done</button>
        </main>
      )}

      {step === "done" && me && (
        <main className="ed-body">
          <div className="ed-row"><Jo mood="paid" size={72} /><Say big={big} text={words} /></div>
          <p>We'll send them {viaWa ? "on WhatsApp" : "by email"} to <b>{sendTo}</b>.</p>
          <ol className="ed-track">
            <li className="on"><span>✓</span>{route === "code" ? "Signed up" : "Selfie taken"}</li>
            <li className="now"><span /> Editing your photos</li>
            <li><span /> {viaWa ? "Sent to your WhatsApp" : "Sent to your email"}</li>
          </ol>
          <p className="ed-quiet">Your guest code is <b>{me.code}</b>, in case the photographer asks. {route === "selfie" && "Your selfie is deleted as soon as your link is sent."}</p>
          <a className="ed-btn ed-btn-2" href={`/m/${me.view_token}`}>Keep this page: my photos</a>
        </main>
      )}
      <footer className="ed-foot">Delivered with Jovita</footer>
    </div>
  );
}

// Saving photos on a phone. Phones only open the share sheet (with "Save Images" → Photos) straight after a tap,
// so the photos are fetched as soon as the page opens, and the tap only has to hand them over.
// They're fetched through /dl/ on the page's own address: the media address only lets the Jovita app read files.
async function fetchPhoto(x) {
  const urls = [`${location.origin}/dl/${x.path.split("/").map(encodeURIComponent).join("/")}`, mediaUrl(x.path)];
  for (const u of urls) {
    try {
      const r = await fetch(u);
      if (!r.ok) continue;
      const b = await r.blob();
      if (!/^image\//.test(b.type)) continue; // the app page itself, when /dl/ isn't there (local testing)
      return new File([b], x.name || `photo.${b.type.split("/")[1] || "jpg"}`, { type: b.type });
    } catch { /* try the next address */ }
  }
  throw new Error("Couldn't get this photo");
}
const canShareFiles = (files) => { try { return !!navigator.canShare?.({ files }); } catch { return false; } };
function downloadEach(files) {
  files.forEach((f, i) => setTimeout(() => {
    const url = URL.createObjectURL(f);
    const a = document.createElement("a");
    a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }, i * 400));
}
// "shared", "cancelled", "late" (the phone wants a fresh tap) or "downloaded"
async function handOver(files, title) {
  if (canShareFiles(files)) {
    try { await navigator.share({ files, title }); return "shared"; }
    catch (e) { return e?.name === "NotAllowedError" ? "late" : "cancelled"; }
  }
  downloadEach(files);
  return "downloaded";
}

export function EventMine() {
  const { token } = useParams();
  const [big, flipBig] = useBigText();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [pic, setPic] = useState(0);
  const [saving, setSaving] = useState("");
  const [forget, setForget] = useState(0); // 0 no, 1 asking, 2 done
  const [files, setFiles] = useState({}); // photo id → File, fetched ahead so Save works on the first tap
  const [again, setAgain] = useState(null); // files ready, but the phone wants one more tap
  const [saveErr, setSaveErr] = useState("");
  const [qs] = useSearchParams();
  const [ordering, setOrdering] = useState(qs.get("prints") === "1"); // the email's "Order prints" button opens this straight away
  const [sent, setSent] = useState(0); // prints in the order just sent
  useEffect(() => { callDrop("mine", { guest: token }).then(setD).catch((e) => setErr(e.message)); }, [token]);
  useEffect(() => {
    if (!d?.photos?.length || d.expired) return;
    let live = true;
    (async () => {
      for (const x of d.photos) { // one at a time, so the first photos are ready quickly on a slow connection
        try { const f = await fetchPhoto(x); if (live) setFiles((m) => ({ ...m, [x.id]: f })); } catch { /* fetched again on tap */ }
      }
    })();
    return () => { live = false; };
  }, [d]);
  useEffect(() => { document.title = d ? `${d.first_name}'s photos · ${d.title}` : "Your photos"; }, [d]);

  if (forget === 2) return <div className={`ed${big ? " big" : ""}`}><main className="ed-body center"><Jo mood="hello" size={140} /><Say big={big} text="Done. Your details and photos link have been deleted. Thank you for coming!" /></main></div>;
  if (err) return <div className={`ed${big ? " big" : ""}`}><main className="ed-body center"><Jo mood="oops" size={140} /><Say big={big} text={err} /></main></div>;
  if (!d) return <div className="ed"><main className="ed-body center"><Jo mood="hello" size={120} /><p className="ed-quiet">Loading your photos…</p></main></div>;

  const photos = d.photos || [];
  const p = photos[pic];
  const save = async (list, which) => {
    setSaveErr(""); setAgain(null);
    const have = list.map((x) => files[x.id]);
    if (have.every(Boolean)) { // ready: hand over straight away, while the tap still counts
      if (await handOver(have, d.title) === "late") setAgain(have);
      return;
    }
    setSaving(which);
    try {
      const got = [];
      for (const x of list) { const f = files[x.id] || await fetchPhoto(x); got.push(f); setFiles((m) => ({ ...m, [x.id]: f })); }
      if (await handOver(got, d.title) === "late") setAgain(got);
    } catch { setSaveErr("Sorry, the photos didn't load. Check your connection and try again."); }
    setSaving("");
  };
  const saveOne = () => save([p], "one");
  const saveAll = () => save(photos, "all");
  const readyN = photos.filter((x) => files[x.id]).length;
  const doForget = async () => { try { await callDrop("forget", { guest: token }); setForget(2); } catch (e) { setErr(e.message); } };

  return (
    <div className={`ed${big ? " big" : ""}`}>
      <Top studio={d.studio} title={d.title} logo={d.logo_path} big={big} flipBig={flipBig} />
      <main className="ed-body mine">
        {d.expired ? <><Jo mood="sleep" size={120} /><Say big={big} text={`Hi ${d.first_name}! This photos link has now closed. Please contact ${d.studio} if you still need your photos.`} /></>
          : !photos.length ? <><div className="ed-row"><Jo mood="think" size={72} /><Say big={big} text={`Hi ${d.first_name}! Your photos aren't ready yet. We'll send you a message as soon as they are.`} /></div><p className="ed-quiet">Your guest code is <b>{d.code}</b>.</p></>
          : <>
            <h1 className="ed-h1">{d.title}</h1>
            <p className="ed-quiet">{photos.length === 1 ? "Your photo" : `Your ${photos.length} photos`}{d.expires_on ? ` · available until ${fday(d.expires_on)}` : ""}</p>
            <div className="ed-view"><img src={thumbUrl(p.path)} onError={(e) => { if (!e.currentTarget.dataset.full) { e.currentTarget.dataset.full = 1; e.currentTarget.src = mediaUrl(p.path); } }} alt={`Photo ${pic + 1} of ${photos.length}`} /></div>
            {photos.length > 1 && <div className="ed-thumbs">{photos.map((x, i) => (
              <button key={x.id} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={i === pic} className={i === pic ? "on" : ""} onClick={() => setPic(i)}>
                <img src={thumbUrl(x.path)} alt="" loading="lazy" onError={(e) => { if (!e.currentTarget.dataset.full) { e.currentTarget.dataset.full = 1; e.currentTarget.src = mediaUrl(x.path); } }} />
              </button>))}</div>}
            {again
              ? <button type="button" className="ed-btn" onClick={async () => { const f = again; setAgain(null); if (await handOver(f, d.title) === "late") setAgain(f); }}>{again.length === 1 ? "Ready. Tap to save your photo" : `Ready. Tap to save all ${again.length}`}</button>
              : <button type="button" className="ed-btn" disabled={!!saving} onClick={photos.length > 1 ? saveAll : saveOne}>{saving === "all" ? `Getting your photos… ${readyN} of ${photos.length}` : photos.length > 1 ? `Save all ${photos.length} photos` : saving ? "Getting your photo…" : "Save this photo"}</button>}
            {photos.length > 1 && !again && <button type="button" className="ed-btn ed-btn-2" disabled={!!saving} onClick={saveOne}>{saving === "one" ? "Getting your photo…" : "Save just this one"}</button>}
            {saveErr ? <p className="ed-quiet" role="alert">{saveErr}</p>
              : <p className="ed-quiet">On iPhone, choose <b>Save {photos.length > 1 ? "Images" : "Image"}</b> to put {photos.length > 1 ? "them" : "it"} in your Photos.</p>}
            {sent > 0 && <div className="ed-order-done" role="status"><Jo mood="paid" size={72} /><p><b>Print order sent.</b> {sent} {sent === 1 ? "print" : "prints"}. {d.studio} will contact you to arrange payment and delivery.</p></div>}
            {ordering && d.promo?.prints
                ? <PrintOrder photos={photos} d={d} token={token} onClose={() => setOrdering(false)} onSent={(n) => { setSent(n); setOrdering(false); setD((v) => ({ ...v, orders: (v.orders || 0) + 1 })); }} />
                : <Promo p={d.promo} studio={d.studio} ordered={sent ? 0 : d.orders || 0} onOrder={() => { setSent(0); setOrdering(true); }} />}
          </>}
        <div className="ed-bottom">
          {forget === 1
            ? <div className="ed-confirm" role="alert"><p>Delete your details and this photos link? This can't be undone.</p><div className="ed-actions two"><button type="button" className="ed-btn ed-btn-2" onClick={() => setForget(0)}>Keep them</button><button type="button" className="ed-btn" onClick={doForget}>Yes, delete</button></div></div>
            : <button type="button" className="ed-link" onClick={() => setForget(1)}>Delete my data</button>}
        </div>
      </main>
      <footer className="ed-foot">Delivered by {d.studio} with Jovita</footer>
    </div>
  );
}
