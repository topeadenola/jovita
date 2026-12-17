// Event Drop, editor side (inside the Jovita app).
//   /events             every event, and New event
//   /events/:id         the event: guests, QR codes, delivery settings, Turn into gallery, Close event
//   /events/:id/drop    the drop page: drop finished photos, Needs a match, Ready to send, and All uploads
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { useUi } from "../components/Shell";
import Icon from "../components/Icon";
import Jo from "../components/Jo";
import { CloseBtn, Empty, Modal, Pill, Toggle, useToast } from "../components/ui";
import { makeThumb, thumbPath, thumbUrl } from "../components/GalleryEditor";
import { mediaPut, mediaRemove, mediaUrl, putSigned } from "../lib/media";
import { saveFile } from "../lib/saveFile";
import { tx } from "../lib/i18n";
import {
  DEFAULTS, FLAG_LABEL, waText, GUEST_PILL, PHOTO_PILL, callDrop, codePrefix, contactOf, deviceLabel, filesFromDrop, flagsOf, guestLink, guestState, indexLinks,
  isPhoto, photoState, photosLink, posterBlob, qrData, setDeviceLabel, settingsOf, waLink,
  STUDIO_ONLY, editorInviteLink, stillRunning, studioOk,
} from "../lib/eventDrop";
import { studioBase } from "../lib/links";
import { WM_DEFAULT, WM_POS } from "../lib/watermark"; // gallery watermark defaults and spot names, read only
import { burnMark, loadMark, logoUrl, markSrc, tileStyle, wmActive, wmAlpha, wmSize, wmXY } from "../lib/eventLogo";
import "../eventdrop.css";

const NEED_SQL = "Event Drop needs update 40 in Supabase first (supabase/RUN-UPDATE-40.sql).";
const nice = (e) => (/event_drops|event_guests|event_photos|relation .* does not exist|schema cache/i.test(e?.message || "") ? NEED_SQL : e?.message || String(e));
const fday = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const ftime = (t) => (t ? new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "");
const mb = (n) => (n / 1024 / 1024).toFixed(1) + " MB";
const plusDays = (date, n) => { const d = date ? new Date(date + "T12:00:00") : new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

// WhatsApp guests: open WhatsApp with the message ready (from the studio's own WhatsApp), then record it as sent.
// window.open runs first, straight from the click, so the browser doesn't block it.
async function sendOnWhatsApp(g, drop, studio) {
  window.open(waLink(g, drop, studio), "_blank", "noopener");
  await callDrop("sent_whatsapp", { guest_ids: [g.id] });
}

async function every(table, col, val, order = "created_at") {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select("*").eq(col, val).order(order, { ascending: false }).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

// One event with its guests, photos and links. Refreshes every 15 s (so two laptops see each other's work)
// and, while open, asks the server to send any links that are due.
// usable: the Studio plan (or a Jovita admin), or an event that hasn't ended yet after leaving Studio. Checked by the database.
// editor: this person was invited to work on another studio's event.
function useDrop(id) {
  const { studio } = useData();
  const [s, setS] = useState({ loading: true });
  const load = useCallback(async () => {
    try {
      const { data: drop, error } = await supabase.from("event_drops").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!drop) return setS({ loading: false, error: "This event doesn't exist any more." });
      const [guests, photos, links, u] = await Promise.all([every("event_guests", "drop_id", id), every("event_photos", "drop_id", id), every("event_photo_guests", "drop_id", id),
        supabase.rpc("event_drop_usable", { p_drop: id })]);
      const usable = u.error ? true : u.data === true; // before update 40 is run: don't lock anyone out
      setS({ loading: false, drop, guests, photos, links, usable, editor: drop.studio_id !== studio.id, ...indexLinks(links) });
    } catch (e) { setS({ loading: false, error: nice(e) }); }
  }, [id, studio.id]);
  useEffect(() => {
    load();
    const t1 = setInterval(load, 15000);
    const t2 = setInterval(() => callDrop("tick", { drop_id: id }).then((r) => r?.sent && load()).catch(() => {}), 30000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, [id, load]);
  return [s, load];
}

// ---------------------------------------------------------------- plan
// Free or Pro opening an Event Drop page: a friendly page with an upgrade button, not an error
export function StudioPlanPage({ ended }) {
  const ui = useUi();
  return (
    <div className="card evx-plan">
      <Jo mood="hello" size={110} />
      <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 520 }}>
        <p className="eyebrow">{tx("Event Drop")}</p>
        <h1 className="h-l">{tx("Event Drop is part of the Studio plan")}</h1>
        {ended && <p>{tx("This event has ended. Your guests' photo links keep working until they expire.")}</p>}
        <p className="sub">{tx("Guests scan a QR code at your event, take a selfie or get a guest code, and their own photos reach them by email or WhatsApp while the party is still going.")}</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-joy" onClick={() => ui?.openUpgrade?.("studio")}><Icon name="star" />{tx("Upgrade to Studio")}</button>
          <Link className="btn btn-ghost" to="/">{tx("Back to Today")}</Link>
        </div>
      </div>
    </div>
  );
}

// An editor opens the invite link the event's owner sent them
export function EditorJoin() {
  const { token } = useParams();
  const nav = useNavigate();
  const [err, setErr] = useState("");
  useEffect(() => {
    callDrop("join_editor", { editor_token: token }).then((r) => nav(`/events/${r.drop_id}/drop`, { replace: true })).catch((e) => setErr(e.message));
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  return err
    ? <div className="card evx-plan"><Jo mood="oops" size={90} /><div><h1 className="h-l">{tx("This invite didn't work")}</h1><p className="sub">{err}</p><Link to="/">{tx("Back to Today")}</Link></div></div>
    : <div className="loading">{tx("Opening the drop page…")}</div>;
}

// ---------------------------------------------------------------- list
function NewEvent({ onClose }) {
  const { studio, clients } = useData();
  const nav = useNavigate();
  const toast = useToast();
  const [f, setF] = useState({ title: "", date: new Date().toISOString().slice(0, 10), location: "", client: "", prefix: codePrefix(studio.name) });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!f.title.trim()) return toast(tx("Give the event a name."));
    const prefix = f.prefix.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
    if (prefix.length < 2) return toast(tx("The guest code start needs 2 to 4 letters."));
    setBusy(true);
    const { data, error } = await supabase.from("event_drops").insert({
      studio_id: studio.id, title: f.title.trim(), event_date: f.date || null, location: f.location.trim(), client_id: f.client || null,
      code_prefix: prefix, settings: DEFAULTS, expires_on: plusDays(f.date, DEFAULTS.days_open),
    }).select("id").single();
    setBusy(false);
    if (error) return toast(nice(error));
    nav(`/events/${data.id}`);
  };
  return (
    <Modal label={tx("New event")} onClose={onClose}>
      <form style={{ display: "flex", flexDirection: "column", gap: 16 }} onSubmit={submit}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><h2 className="h-l">{tx("New event")}</h2><CloseBtn onClick={onClose} /></div>
        <div className="field"><label htmlFor="ev-t">{tx("Event name")}</label><input id="ev-t" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={tx("e.g. Kemi and Dayo's wedding")} maxLength={140} /></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="ev-d">{tx("Date")}</label><input id="ev-d" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="field"><label htmlFor="ev-l">{tx("Place")}</label><input id="ev-l" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder={tx("e.g. Lekki, Lagos")} /></div>
        </div>
        <div className="form-grid">
          <div className="field"><label htmlFor="ev-c">{tx("Client (optional)")}</label>
            <select id="ev-c" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })}>
              <option value="">{tx("No client yet")}</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="ev-p">{tx("Guest codes start with")}</label><input id="ev-p" value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value.toUpperCase() })} maxLength={4} /></div>
        </div>
        <p className="sub" style={{ fontSize: 13 }}>{tx("Guests get codes like {c}-001. Sign-ups open straight away; you get two QR codes for the set.", { c: f.prefix || "JV" })}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><button type="button" className="btn btn-ghost" data-dismiss onClick={onClose}>{tx("Cancel")}</button><button className="btn btn-primary" disabled={busy}>{busy ? tx("Creating…") : tx("Create event")}</button></div>
      </form>
    </Modal>
  );
}

export function EventsList() {
  const ui = useUi();
  const { studio } = useData();
  const ok = studioOk(ui);
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  const [form, setForm] = useState(false);
  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from("event_drops").select("*").order("created_at", { ascending: false });
      if (error) return setErr(nice(error));
      const counts = await Promise.all(data.map(async (d) => {
        const [g, p] = await Promise.all([
          supabase.from("event_guests").select("id", { count: "exact", head: true }).eq("drop_id", d.id),
          supabase.from("event_photos").select("id", { count: "exact", head: true }).eq("drop_id", d.id),
        ]);
        return { ...d, guests: g.count || 0, photos: p.count || 0 };
      }));
      setList(counts);
    })();
  }, []);
  // Off Studio: only events still running (from before the downgrade) and events you were invited to edit
  const shown = list && (ok ? list : list.filter((d) => d.studio_id !== studio.id || stillRunning(d)));
  if (!ok && list && !shown.length) return <StudioPlanPage />;
  const href = (d) => (d.studio_id !== studio.id ? `/events/${d.id}/drop` : `/events/${d.id}`);
  return (
    <>
      <div className="head"><div><p className="eyebrow">{tx("Event Drop")}</p><h1 className="h-l">{tx("Photos to guests, on the day")}</h1></div>
        {ok && <button className="btn btn-primary" onClick={() => setForm(true)}><Icon name="plus" />{tx("New event")}</button>}</div>
      {!ok && list && shown.some((d) => d.studio_id === studio.id) && (
        <div className="evx-tip" style={{ alignItems: "center" }}><Jo mood="hello" size={44} /><div style={{ flex: 1 }}><b>{tx("Event Drop is part of the Studio plan")}</b><br />{tx("Events you already made stay open until they end, so guests still get their photos. New events need Studio.")}</div>
          <button type="button" className="btn btn-joy btn-sm" onClick={() => ui?.openUpgrade?.("studio")}>{tx("Upgrade to Studio")}</button></div>)}
      {err ? <div className="card"><p className="err">{err}</p></div>
        : !list ? <div className="loading">{tx("Loading…")}</div>
        : !shown.length ? <Empty icon="camera" title={tx("No events yet")} text={tx("Guests scan a QR code, take a selfie, and get their own photos by email while the event is still going.")} action={<button className="btn btn-primary" onClick={() => setForm(true)}>{tx("New event")}</button>} />
        : <div className="evx-cards">{shown.map((d) => (
          <Link key={d.id} to={href(d)} className="card evx-card">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b style={{ fontSize: 16 }}>{d.title}</b><Pill c={d.status === "live" ? "p-success" : "p-neutral"}>{d.status === "live" ? tx("Live") : tx("Closed")}</Pill></div>
            <p className="sub" style={{ fontSize: 13 }}>{[fday(d.event_date), d.location].filter(Boolean).join(" · ")}</p>
            <p style={{ fontSize: 14 }}>{tx("{g} guests · {p} photos", { g: d.guests, p: d.photos })}{d.gallery_id ? " · " + tx("in a gallery") : ""}{d.studio_id !== studio.id ? " · " + tx("you're an editor") : ""}</p>
          </Link>))}</div>}
      {form && <NewEvent onClose={() => setForm(false)} />}
    </>
  );
}

// ---------------------------------------------------------------- event page
function QrCard({ drop, studio }) {
  const toast = useToast();
  const [qr, setQr] = useState({});
  const links = { selfie: guestLink(drop, studio), code: guestLink(drop, studio, "code") };
  useEffect(() => { Promise.all([qrData(links.selfie, 300), qrData(links.code, 300)]).then(([selfie, code]) => setQr({ selfie, code })).catch(() => {}); }, [links.selfie, links.code]);
  const posters = async () => {
    for (const route of ["selfie", "code"]) {
      const blob = await posterBlob({ studioName: studio.name, title: drop.title, url: links[route], route });
      await saveFile(blob, `${drop.title} - ${route === "code" ? "no selfie" : "selfie"} QR.png`, "image/png");
    }
  };
  const copy = () => navigator.clipboard?.writeText(`${tx("With a selfie")}: ${links.selfie}\n${tx("No selfie")}: ${links.code}`).then(() => toast(tx("Links copied")), () => toast(links.selfie));
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 className="h-m" style={{ fontSize: 20 }}>{tx("QR codes for the set")}</h2>
      <div className="evx-qrs">
        <div className="evx-qr">{qr.selfie ? <img src={qr.selfie} alt={tx("QR code for guests with a selfie")} /> : null}<b>{tx("Selfie")}</b><span>{tx("Photos in 20 minutes or less")}</span></div>
        <div className="evx-qr alt">{qr.code ? <img src={qr.code} alt={tx("QR code for guests without a selfie")} /> : null}<b>{tx("No selfie")}</b><span>{tx("Guest code · photos in 45 minutes or more")}</span></div>
      </div>
      <p className="sub" style={{ fontSize: 12, overflowWrap: "anywhere" }}>{links.selfie}</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={posters}><Icon name="download" />{tx("Download posters")}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={copy}><Icon name="link" />{tx("Copy links")}</button>
      </div>
    </div>
  );
}

// Editors: anyone with a Jovita login, on any plan, can use this one event's drop page once they open the invite link
function Editors({ drop }) {
  const toast = useToast();
  const [list, setList] = useState([]);
  const load = useCallback(() => { supabase.from("event_editors").select("*").eq("drop_id", drop.id).order("created_at").then(({ data }) => setList(data || [])); }, [drop.id]);
  useEffect(() => { load(); }, [load]);
  if (!drop.editor_token) return null;
  const remove = async (e) => { const { error } = await supabase.from("event_editors").delete().eq("drop_id", drop.id).eq("user_id", e.user_id); if (error) toast(nice(error)); else load(); };
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h2 className="h-m" style={{ fontSize: 20 }}>{tx("Editors on this event")}</h2>
      <p className="sub" style={{ fontSize: 14 }}>{tx("Send this link to your editors. They sign in to Jovita (any plan) and get this event's drop page, nothing else.")}</p>
      {list.map((e) => (
        <div key={e.user_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 14 }}>
          <span>{e.label || tx("Editor")}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(e)}><Icon name="x" />{tx("Remove")}</button>
        </div>))}
      <button type="button" className="btn btn-secondary" onClick={() => navigator.clipboard?.writeText(editorInviteLink(drop)).then(() => toast(tx("Editor invite link copied")))}><Icon name="link" />{tx("Copy editor invite link")}</button>
    </div>
  );
}

function Settings({ drop, onSaved }) {
  const toast = useToast();
  const s = settingsOf(drop);
  const save = async (patch, extra = {}) => {
    const { error } = await supabase.from("event_drops").update({ settings: { ...s, ...patch }, updated_at: new Date().toISOString(), ...extra }).eq("id", drop.id);
    if (error) toast(nice(error)); else onSaved();
  };
  const num = (k, min, max) => (e) => { const v = Math.max(min, Math.min(max, Number(e.target.value) || min)); if (v !== s[k]) save({ [k]: v }, k === "days_open" ? { expires_on: plusDays(drop.event_date, v) } : {}); };
  return (
    <div className="card">
      <h2 className="h-m" style={{ fontSize: 20, marginBottom: 6 }}>{tx("Delivery settings")}</h2>
      <div className="evx-kv"><span>{tx("Send emails automatically, without checking")}</span><Toggle on={s.auto_send} label={tx("Send emails automatically, without checking")} onChange={(v) => save({ auto_send: v })} /></div>
      <p className="sub" style={{ fontSize: 12, marginTop: -4 }}>{s.auto_send ? tx("On: emails go out by themselves a few minutes after a guest's last photo.") : tx("Off: you check each guest's photos and message, then press Send.")}</p>
      <div className="evx-kv"><label htmlFor="ev-after">{tx("Minutes after a guest's last photo")}</label><input id="ev-after" type="number" min="0" max="240" defaultValue={s.send_after_minutes} onBlur={num("send_after_minutes", 0, 240)} /></div>
      <div className="evx-kv"><label htmlFor="ev-conf">{tx("Match confidence (%)")}</label><input id="ev-conf" type="number" min="80" max="99" defaultValue={s.match_threshold} onBlur={num("match_threshold", 80, 99)} /></div>
      <div className="evx-kv"><label htmlFor="ev-days">{tx("Guest links open for (days)")}</label><input id="ev-days" type="number" min="1" max="365" defaultValue={s.days_open} onBlur={num("days_open", 1, 365)} /></div>
      <div className="evx-kv"><span>{tx("Tell guests by")}</span><b style={{ textAlign: "right" }}>{tx("Email or WhatsApp, the guest's choice")}</b></div>
      <p className="sub" style={{ fontSize: 12 }}>{tx("WhatsApp links always open in your WhatsApp, ready for you to press send.")}</p>
      <div className="evx-kv"><span>{tx("Selfies")}</span><b style={{ textAlign: "right" }}>{tx("Deleted once the link is sent, or after 24 hours")}</b></div>
      {drop.expires_on && <p className="sub" style={{ fontSize: 12, marginTop: 8 }}>{tx("Guest links open until {d}.", { d: fday(drop.expires_on) })}</p>}
    </div>
  );
}

// The event's logo or watermark, put into every photo as it's dropped (see burnMark in lib/watermark.js).
// Everything about it lives on the event page: a card in the sidebar, and the editor it opens (upload or pick the logo,
// drag it to its spot on the preview, size and strength). Saved in event_drops.settings.watermark, so invited editors'
// laptops use it too. The logo file lives in studio-assets (the studio's own logo, or one uploaded for this event:
// <studio>/event-logo-<event>-<time>.<ext>).
const isEventLogo = (path) => /\/event-logo-/.test(path || "");
const POS_NAME = Object.fromEntries(WM_POS);
const wmSummary = (wm) => {
  if (!wmActive(wm)) return tx("Off. Photos go out as you drop them.");
  const what = wm.kind === "logo" ? (isEventLogo(wm.logo_path) ? tx("This event's logo") : tx("Your studio logo")) : `“${wm.text}”`;
  const where = wm.pos === "custom" ? tx("your own spot") : tx(POS_NAME[wm.pos] || "Bottom right").toLowerCase();
  return tx("{what}, {where}, {size}% wide", { what, where, size: wm.size });
};

// The preview photo with the logo on it. With onMove, the logo can be dragged (or the photo tapped) to place it,
// and moved with the arrow keys. Sizes and spots are in % of the photo, so they work the same on every photo size.
function LogoStage({ wm, studioName, ratio = 1.5, photo, onMove }) {
  const box = useRef(null);
  const [logoRatio, setLogoRatio] = useState(0.4); // logo height ÷ width, read when the picture loads
  const [dragging, setDragging] = useState(false);
  const grab = useRef(null);
  const tile = wm.pos === "tile";
  const src = markSrc(wm, studioName);
  const size = wmSize(wm);
  const hPct = size * logoRatio * ratio; // logo height in % of the photo's height
  const [x, y] = wmXY(wm);
  const place = (cx, cy) => {
    const r = box.current.getBoundingClientRect();
    const lw = (r.width * size) / 100, lh = lw * logoRatio;
    const nx = r.width - lw > 0 ? (cx - r.left - grab.current.dx) / (r.width - lw) : 0.5;
    const ny = r.height - lh > 0 ? (cy - r.top - grab.current.dy) / (r.height - lh) : 0.5;
    onMove(Math.min(1, Math.max(0, nx)), Math.min(1, Math.max(0, ny)));
  };
  const down = (e) => {
    if (!onMove || tile || e.button > 0) return;
    e.preventDefault();
    const r = box.current.getBoundingClientRect();
    const lw = (r.width * size) / 100, lh = lw * logoRatio;
    const onLogo = e.target.closest?.(".evx-stage-logo");
    // Grabbing the logo keeps it under the finger where it was held; tapping elsewhere centres it there
    grab.current = onLogo ? { dx: e.clientX - r.left - (r.width - lw) * x, dy: e.clientY - r.top - (r.height - lh) * y } : { dx: lw / 2, dy: lh / 2 };
    box.current.setPointerCapture?.(e.pointerId);
    setDragging(true);
    place(e.clientX, e.clientY);
  };
  const move = (e) => { if (dragging) place(e.clientX, e.clientY); };
  const up = () => setDragging(false);
  const key = (e) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    onMove(Math.min(1, Math.max(0, x + d[0])), Math.min(1, Math.max(0, y + d[1])));
  };
  return (
    <div ref={box} className={`evx-stage${onMove && !tile ? " live" : ""}${dragging ? " dragging" : ""}`} style={{ aspectRatio: String(ratio) }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {photo ? <img className="evx-stage-photo" src={photo} alt="" draggable={false} /> : <span className={`evx-stage-photo evx-wm-blank${ratio < 1 ? " tall" : ""}`} />}
      {tile ? <span className="evx-stage-tile" style={tileStyle(wm, studioName) || undefined} />
        : <img className="evx-stage-logo" src={src} alt="" draggable={false} tabIndex={onMove ? 0 : -1} role={onMove ? "button" : undefined}
          aria-label={onMove ? tx("Logo. Drag it to move it, or use the arrow keys (Shift for bigger steps).") : undefined} onKeyDown={onMove ? key : undefined}
          onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setLogoRatio(i.naturalHeight / i.naturalWidth); }}
          style={{ width: `${size}%`, left: `calc((100% - ${size}%) * ${x})`, top: `calc((100% - ${hPct}%) * ${y})`, opacity: wmAlpha(wm) }} />}
    </div>
  );
}

function LogoOnPhotos({ drop, onSaved }) {
  const { studio } = useData();
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).get("logo") === "1");
  const wm = { ...WM_DEFAULT, ...(settingsOf(drop).watermark || {}) };
  const on = wmActive(wm);
  return (
    <div className="card evx-wm" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 className="h-m" style={{ fontSize: 20 }}>{tx("Your logo on the photos")}</h2>
      {on ? <LogoStage wm={wm} studioName={studio.name} /> : null}
      <p className="sub" style={{ fontSize: 14 }}>{on ? wmSummary(wm) : tx("Put your logo, the event's own logo, or a line of text on every photo guests get. You choose exactly where it sits and how big it is.")}</p>
      <button type="button" className={`btn ${on ? "btn-secondary" : "btn-primary"} btn-sm`} onClick={() => setOpen(true)}><Icon name="image" />{on ? tx("Change logo or spot") : tx("Add your logo")}</button>
      {open && <LogoEditor drop={drop} start={wm} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved(); }} />}
    </div>
  );
}

// The studio's promo: "Order prints" (guests pick which of their own photos to print, update 42) and a website link, in a box
// at the bottom of the delivery email and the guest's photos page (both built by the event-drop function). Shown only when on.
// Saved in event_drops.settings.promo for this event; "Use this for all my events" also saves it in studios.event_promo
// (update 41), which events without their own promo use. Links are https:// only.
const PROMO_EMPTY = { prints: false, prints_price: "", website: "" };
const jovitaSite = (studio) => (studio?.custom_domain && studio.custom_domain_status === "active" ? `https://${studio.custom_domain}` : studio?.slug ? `https://${studio.slug}.getjovita.com` : "");
// "" stays "", a bare address gets https://, anything else (http://, javascript:, …) is refused
function httpsOnly(v) {
  const t = String(v || "").trim();
  if (!t) return { ok: true, url: "" };
  const url = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t.replace(/^\/+/, "")}`;
  return /^https:\/\/[^\s"'<>]+\.[^\s"'<>]+$/i.test(url) && url.length <= 500 ? { ok: true, url } : { ok: false, url: t };
}
const promoPrints = (p) => !!(p && (p.prints === true || p.prints_url)); // an older "Buy prints" link counts as on
const promoFilled = (p) => !!(p && (promoPrints(p) || p.website));
function PromoCard({ drop, onSaved }) {
  const { studio, updateStudio } = useData();
  const toast = useToast();
  const own = settingsOf(drop).promo; // undefined: this event follows the studio's promo (if any)
  const shared = studio.event_promo && typeof studio.event_promo === "object" ? studio.event_promo : null;
  const now = own ?? shared; // what guests get today
  const live = promoFilled(now);
  const startVals = () => { const v = { ...PROMO_EMPTY, ...(now || { website: jovitaSite(studio) }) }; return { prints: promoPrints(v), prints_price: v.prints_price || "", website: v.website || "" }; };
  const [f, setF] = useState(startVals);
  const [all, setAll] = useState(own === undefined && !!shared);
  const [bad, setBad] = useState({});
  const [busy, setBusy] = useState("");
  const set = (k) => (e) => { setF((v) => ({ ...v, [k]: e.target.value })); setBad((b) => ({ ...b, [k]: "" })); };
  const write = async (promo, toStudio) => {
    // On top of the latest settings, so nothing else on the event is overwritten
    const { data: cur } = await supabase.from("event_drops").select("settings").eq("id", drop.id).maybeSingle();
    const { error } = await supabase.from("event_drops").update({ settings: { ...(cur?.settings || drop.settings || {}), promo }, updated_at: new Date().toISOString() }).eq("id", drop.id);
    if (error) throw new Error(nice(error));
    if (toStudio) {
      try { await updateStudio({ event_promo: promo }); }
      catch { return tx("Saved for this event. To use it for all your events, run update 41 in Supabase first (supabase/RUN-UPDATE-41.sql)."); }
    }
    return "";
  };
  const save = async (e) => {
    e?.preventDefault();
    const ws = httpsOnly(f.website);
    const errs = { website: ws.ok ? "" : tx("Use a link that starts with https://") };
    setBad(errs);
    if (errs.website) return;
    const promo = { prints: !!f.prints, prints_price: f.prints ? String(f.prints_price || "").replace(/\s+/g, " ").trim().slice(0, 40) : "", website: ws.url };
    setF(promo);
    setBusy("save");
    try {
      const warn = await write(promo, all);
      if (warn) toast(warn);
      else toast(promoFilled(promo) ? (all ? tx("Saved. Guests of all your events see it.") : tx("Saved. Guests see it in their email and on their photos page.")) : tx("Saved. Guests won't see a promo box."), true);
      onSaved();
    } catch (err) { toast(err.message); } finally { setBusy(""); }
  };
  const hide = async () => {
    setBusy("hide");
    try { await write({}, false); setF({ ...PROMO_EMPTY }); toast(tx("Removed from this event."), true); onSaved(); }
    catch (err) { toast(err.message); } finally { setBusy(""); }
  };
  const site = jovitaSite(studio);
  return (
    <form className="card evx-promo" onSubmit={save} noValidate>
      <h2 className="h-m" style={{ fontSize: 20 }}>{tx("Promote your studio")}</h2>
      <p className="sub" style={{ fontSize: 14 }}>{live
        ? (own === undefined ? tx("Guests see this at the bottom of their email and photos page. It comes from your settings for all events.") : tx("Guests see this at the bottom of their email and photos page."))
        : tx("Let guests order prints of their own photos, and show your website, at the bottom of their email and photos page. Leave it off and guests see nothing extra.")}</p>
      <label className="evx-promo-all"><input type="checkbox" checked={!!f.prints} onChange={(e) => setF((v) => ({ ...v, prints: e.target.checked }))} /> {tx("Guests can order prints of their photos")}</label>
      {f.prints && <p className="sub" style={{ fontSize: 13, margin: 0 }}>{tx("They pick which photos and how many. You get an email and the order shows on this page. You contact them to take payment and deliver.")}</p>}
      {f.prints && <div className="field evx-promo-f">
        <label htmlFor="pr-price">{tx("Print price")} <span className="sub">{tx("(optional)")}</span></label>
        <input id="pr-price" type="text" maxLength={40} placeholder={tx("e.g. from ₦5,000 a print")} value={f.prints_price} onChange={set("prints_price")} />
      </div>}
      <div className="field evx-promo-f">
        <label htmlFor="pr-site">{tx("Your website")}</label>
        <input id="pr-site" type="url" inputMode="url" placeholder="https://" value={f.website} onChange={set("website")} aria-invalid={!!bad.website} aria-describedby={bad.website ? "pr-site-err" : undefined} />
        {bad.website && <p className="evx-promo-err" id="pr-site-err" role="alert">{bad.website}</p>}
        {site && f.website !== site && <button type="button" className="evx-promo-use" onClick={() => { setF((v) => ({ ...v, website: site })); setBad((b) => ({ ...b, website: "" })); }}>{tx("Use my Jovita site")}</button>}
      </div>
      <label className="evx-promo-all"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {tx("Use this for all my events")}</label>
      <div className="evx-promo-act">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!!busy}>{busy === "save" ? tx("Saving…") : tx("Save")}</button>
        {live && <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={hide}>{busy === "hide" ? tx("Removing…") : tx("Remove from this event")}</button>}
      </div>
    </form>
  );
}

// Print orders guests sent from their photos page (update 42). The studio contacts them about payment and delivery.
const waChat = (n) => `https://wa.me/${String(n || "").replace(/\D/g, "")}`;
function PrintOrders({ drop }) {
  const toast = useToast();
  const [list, setList] = useState(null); // null: loading or update 42 not run
  const [showDone, setShowDone] = useState(false);
  const load = useCallback(() => {
    supabase.from("event_print_orders").select("*").eq("drop_id", drop.id).order("created_at", { ascending: false }).then(({ data, error }) => setList(error ? null : data || []));
  }, [drop.id]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  if (!list || !list.length) return null;
  const open = list.filter((o) => o.status !== "done");
  const shown = showDone ? list : open;
  const mark = async (o, done) => {
    const { error } = await supabase.from("event_print_orders").update({ status: done ? "done" : "new", done_at: done ? new Date().toISOString() : null }).eq("id", o.id);
    if (error) toast(nice(error)); else load();
  };
  return (
    <div className="card evx-orders">
      <h2 className="h-m" style={{ fontSize: 20 }}>{tx("Print orders")}{open.length ? ` · ${open.length}` : ""}</h2>
      <p className="sub" style={{ fontSize: 14 }}>{tx("Guests picked these from their photos. Contact them to take payment and arrange delivery, then mark the order done.")}</p>
      {!shown.length && <p className="sub" style={{ fontSize: 14 }}>{tx("All orders are done.")}</p>}
      {shown.map((o) => (
        <div key={o.id} className={`evx-order${o.status === "done" ? " done" : ""}`}>
          <div className="evx-order-head"><b>{o.guest_name || tx("Guest")} · {tx("{n} prints", { n: o.prints })}</b><span className="sub" style={{ fontSize: 12 }}>{ftime(o.created_at)}</span></div>
          <div>{o.channel === "whatsapp"
            ? <a href={waChat(o.contact)} target="_blank" rel="noopener noreferrer">{tx("WhatsApp")} {o.contact}</a>
            : <a href={`mailto:${o.contact}`}>{o.contact}</a>}</div>
          <div className="evx-order-pics">{(o.items || []).map((x) => (
            <a key={x.photo_id} className="evx-order-pic" href={mediaUrl(x.path)} target="_blank" rel="noopener noreferrer" title={x.name || ""}>
              <img src={thumbUrl(x.path)} alt={x.name || tx("Photo")} loading="lazy" onError={(e) => { if (!e.currentTarget.dataset.full) { e.currentTarget.dataset.full = 1; e.currentTarget.src = mediaUrl(x.path); } }} />
              <b>×{x.qty}</b>
            </a>))}</div>
          {o.note && <p className="evx-order-note">{o.note}</p>}
          <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => mark(o, o.status !== "done")}>{o.status === "done" ? tx("Not done yet") : tx("Mark done")}</button></div>
        </div>))}
      {list.length > open.length && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowDone((v) => !v)}>{showDone ? tx("Hide done orders") : tx("Show done orders ({n})", { n: list.length - open.length })}</button>}
    </div>
  );
}

function LogoEditor({ drop, start, onClose, onSaved }) {
  const { studio } = useData();
  const toast = useToast();
  const [wm, setWmState] = useState(start);
  const [busy, setBusy] = useState("");
  const [shape, setShape] = useState("landscape");
  const [trial, setTrial] = useState(null); // { url, ratio }: one of the photographer's own photos, only on this laptop, never uploaded
  const input = useRef(null), trialInput = useRef(null);
  const fresh = useRef([]); // logos uploaded while this is open: removed again if they don't get saved
  useEffect(() => () => { if (trial?.url) URL.revokeObjectURL(trial.url); }, [trial]);
  const saved = Array.isArray(studio.watermarks) ? studio.watermarks : [];
  const setWm = (patch) => setWmState((old) => ({ ...old, ...patch }));
  const on = wmActive(wm);

  const upload = async (file) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) return toast(tx("Use a PNG, JPG, WebP or SVG file."));
    if (file.size > 5 * 1024 * 1024) return toast(tx("Logos can be up to 5 MB."));
    setBusy("logo");
    try {
      const ext = file.type === "image/svg+xml" ? "svg" : file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      const path = `${studio.id}/event-logo-${drop.id}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("studio-assets").upload(path, file, { contentType: file.type, cacheControl: "31536000" });
      if (error) throw error;
      fresh.current.push(path);
      setWm({ kind: "logo", logo_path: path });
    } catch (e) { toast(tx("Couldn't upload the logo: {err}", { err: e.message })); } finally { setBusy(""); }
  };
  const tryPhoto = async (file) => {
    if (!file || !isPhoto(file)) return file && toast(tx("Only JPEG, PNG or WebP photos, please."));
    try {
      const bmp = await createImageBitmap(file);
      const r = bmp.width / bmp.height; bmp.close?.();
      setTrial({ url: URL.createObjectURL(file), ratio: r });
    } catch { toast(tx("Couldn't open that photo.")); }
  };
  const pick = (k) => {
    if (k === "logo") {
      if (wm.logo_path) return setWm({ kind: "logo" });
      if (studio.logo_path) return setWm({ kind: "logo", logo_path: studio.logo_path });
      setWm({ kind: "logo" }); return input.current?.click();
    }
    setWm({ kind: k, ...(k === "text" && !wm.text ? { text: `© ${studio.name || ""}`.trim() } : {}) });
  };
  const cancel = () => {
    if (fresh.current.length) supabase.storage.from("studio-assets").remove(fresh.current).catch(() => {});
    onClose();
  };
  const save = async (e) => {
    e?.preventDefault();
    if (wm.kind === "logo" && !wm.logo_path) return toast(tx("Upload a logo first, or choose Text or None."));
    setBusy("save");
    const next = { ...wm, ...(wm.pos === "custom" ? { x: +wmXY(wm)[0].toFixed(4), y: +wmXY(wm)[1].toFixed(4) } : {}) };
    // On top of the latest settings, so nothing else on the event is overwritten
    const { data: cur } = await supabase.from("event_drops").select("settings").eq("id", drop.id).maybeSingle();
    const { error } = await supabase.from("event_drops").update({ settings: { ...(cur?.settings || drop.settings || {}), watermark: next }, updated_at: new Date().toISOString() }).eq("id", drop.id);
    setBusy("");
    if (error) return toast(nice(error));
    // Tidy up event logos that are no longer used (never the studio's own logo)
    const keep = next.kind === "logo" ? next.logo_path : "";
    const gone = [...fresh.current, start.logo_path].filter((p) => isEventLogo(p) && p !== keep);
    if (gone.length) supabase.storage.from("studio-assets").remove([...new Set(gone)]).catch(() => {});
    fresh.current = [];
    toast(wmActive(next) ? tx("Saved. Every photo you drop from now on gets it.") : tx("Saved. Photos go out without a logo."), true);
    onSaved();
  };
  const ratio = trial ? trial.ratio : shape === "portrait" ? 2 / 3 : 1.5;
  return (
    <Modal label={tx("Your logo on the photos")} onClose={cancel} wide>
      <form className="evx-logo-ed" onSubmit={save}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}><h2 className="h-l">{tx("Your logo on the photos")}</h2><CloseBtn onClick={cancel} /></div>
        <div className="evx-logo-cols">
          <div className="evx-logo-left">
            {on ? <LogoStage wm={wm} studioName={studio.name} ratio={ratio} photo={trial?.url} onMove={(x, y) => setWm({ pos: "custom", x, y })} />
              : <div className="evx-stage evx-stage-empty" style={{ aspectRatio: String(ratio) }}><span className={`evx-stage-photo evx-wm-blank${ratio < 1 ? " tall" : ""}`} /><b>{wm.kind === "logo" ? tx("Upload your logo to place it") : tx("Choose Logo or Text to place it")}</b></div>}
            <p className="sub" style={{ fontSize: 13 }}>{wm.pos === "tile" ? tx("Repeated across the whole photo.") : tx("Drag the logo to exactly where you want it. It lands in the same spot on every photo, wide or tall.")}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div className="seg" role="group" aria-label={tx("Preview shape")}>
                {[["landscape", "Wide photo"], ["portrait", "Tall photo"]].map(([k, l]) => <button key={k} type="button" aria-pressed={!trial && shape === k} onClick={() => { setTrial(null); setShape(k); }}>{tx(l)}</button>)}
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => trialInput.current?.click()}><Icon name="image" />{trial ? tx("Try another photo") : tx("Try it on one of your photos")}</button>
              <input ref={trialInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { tryPhoto(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
            {trial && <p className="sub" style={{ fontSize: 12 }}>{tx("Only shown here on this laptop. It isn't uploaded.")}</p>}
          </div>
          <div className="evx-logo-right">
            <div className="seg" role="group" aria-label={tx("Logo on the photos")}>
              {[["none", "None"], ["logo", "Logo"], ["text", "Text"]].map(([k, l]) => <button key={k} type="button" aria-pressed={wm.kind === k} onClick={() => pick(k)}>{tx(l)}</button>)}
            </div>
            {wm.kind === "logo" && (
              <div className="evx-wm-logo">
                <span className="evx-wm-chip">{wm.logo_path ? <img src={logoUrl(wm.logo_path)} alt="" /> : <Icon name="image" />}</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
                  <b style={{ fontSize: 14 }}>{!wm.logo_path ? tx("No logo yet") : isEventLogo(wm.logo_path) ? tx("This event's logo") : tx("Your studio logo")}</b>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy === "logo"} onClick={() => input.current?.click()}><Icon name="image" />{busy === "logo" ? tx("Uploading…") : wm.logo_path ? tx("Upload a different logo") : tx("Upload a logo")}</button>
                    {studio.logo_path && wm.logo_path !== studio.logo_path && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWm({ logo_path: studio.logo_path })}>{tx("Use my studio logo")}</button>}
                  </div>
                </div>
              </div>)}
            {wm.kind === "logo" && <p className="sub" style={{ fontSize: 12, marginTop: -6 }}>{tx("PNG with a clear (transparent) background works best. PNG, JPG, WebP or SVG, up to 5 MB.")}</p>}
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
            {wm.kind === "text" && <div className="field"><label htmlFor="evx-wm-text">{tx("Text")}</label><input id="evx-wm-text" value={wm.text} maxLength={60} onChange={(e) => setWm({ text: e.target.value })} /></div>}
            {wm.kind !== "none" && <>
              <div className="field"><label>{tx("Quick spots")}</label>
                <div className="wm-pos">{WM_POS.map(([k, l]) => <button key={k} type="button" aria-pressed={wm.pos === k} onClick={() => setWm({ pos: k })}>{tx(l)}</button>)}</div>
                {wm.pos === "custom" && <span className="help">{tx("Your own spot. Pick a quick spot to snap back.")}</span>}
                {wm.pos === "tile" && <span className="help">{tx("Repeating it across the photo covers faces too, so face matching may miss some guests. A corner is safest.")}</span>}</div>
              <div className="field"><label htmlFor="evx-wm-size">{tx("Size (% of the photo's width)")}</label><div className="wm-range"><input id="evx-wm-size" type="range" min="5" max="60" value={wm.size} onChange={(e) => setWm({ size: Number(e.target.value) })} /><b>{wm.size}%</b></div></div>
              <div className="field"><label htmlFor="evx-wm-op">{tx("Strength")}</label><div className="wm-range"><input id="evx-wm-op" type="range" min="10" max="90" value={wm.opacity} onChange={(e) => setWm({ opacity: Number(e.target.value) })} /><b>{wm.opacity}%</b></div></div>
            </>}
            {saved.length > 0 && <div className="field"><label htmlFor="evx-wm-saved">{tx("Your saved gallery designs")}</label>
              <select id="evx-wm-saved" value="" onChange={(e) => { const x = saved.find((y) => y.id === e.target.value); if (x) { const { id: _i, name: _n, ...rest } = x; setWm(rest); } }}><option value="">{tx("Use a saved design…")}</option>{saved.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>}
          </div>
        </div>
        <p className="sub" style={{ fontSize: 13 }}>{tx("Goes into every photo you and your editors drop after you save. Guests see it, save it and share it with the photo. Photos already dropped stay as they are.")}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button type="button" className="btn btn-ghost" onClick={cancel}>{tx("Cancel")}</button>
          <button className="btn btn-primary" disabled={!!busy}>{busy === "save" ? tx("Saving…") : tx("Save")}</button>
        </div>
      </form>
    </Modal>
  );
}

function ToGallery({ drop, total, onClose, onDone }) {
  const { clients, insert, studio } = useData();
  const toast = useToast();
  const [cid, setCid] = useState(drop.client_id || clients[0]?.id || "new");
  const [nc, setNc] = useState({ name: "", email: "" });
  const [title, setTitle] = useState(drop.title);
  const [prog, setProg] = useState(null);
  const go = async (e) => {
    e.preventDefault();
    try {
      let c = cid;
      if (c === "new") {
        if (!nc.name.trim()) return toast(tx("Add the client's name."));
        c = (await insert("clients", { name: nc.name.trim(), email: nc.email.trim().toLowerCase(), phone: "", city: "", status: "client" })).id;
      }
      setProg({ done: 0 });
      const g = await insert("galleries", { client_id: c, title: title.trim() || drop.title, status: "draft", event_date: drop.event_date || null });
      let after = null, done = 0, failed = 0;
      for (;;) {
        const r = await callDrop("to_gallery", { drop_id: drop.id, gallery_id: g.id, after });
        done += r.copied; failed += r.failed; setProg({ done });
        if (r.done || !r.next) break;
        after = r.next;
      }
      if (!drop.client_id) await supabase.from("event_drops").update({ client_id: c }).eq("id", drop.id);
      toast(failed ? tx("Gallery made with {n} photos ({f} couldn't be copied)", { n: done, f: failed }) : tx("Gallery made with {n} photos", { n: done }), true);
      onDone(g.id);
    } catch (x) { setProg(null); toast(nice(x)); }
  };
  return (
    <Modal label={tx("Turn into gallery")} onClose={() => !prog && onClose()}>
      <form style={{ display: "flex", flexDirection: "column", gap: 16 }} onSubmit={go}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><h2 className="h-l">{tx("Turn into gallery")}</h2>{!prog && <CloseBtn onClick={onClose} />}</div>
        <p className="sub">{tx("Copies the {n} photos into a new gallery on your profile, ready to share with your client. Guests' selfies never go with it (they're never kept).", { n: total })}</p>
        <div className="field"><label htmlFor="tg-t">{tx("Gallery name")}</label><input id="tg-t" value={title} onChange={(e) => setTitle(e.target.value)} disabled={!!prog} /></div>
        <div className="field"><label htmlFor="tg-c">{tx("Whose gallery?")}</label>
          <select id="tg-c" value={cid} onChange={(e) => setCid(e.target.value)} disabled={!!prog}>
            <option value="new">{tx("+ New client")}</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>
        {cid === "new" && <div className="form-grid">
          <div className="field"><label htmlFor="tg-n">{tx("Client name")}</label><input id="tg-n" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} disabled={!!prog} /></div>
          <div className="field"><label htmlFor="tg-e">{tx("Client email")}</label><input id="tg-e" type="email" value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} placeholder={tx("Optional")} disabled={!!prog} /></div>
        </div>}
        {prog && <div><div className="evx-bar"><i style={{ width: `${Math.round((prog.done / Math.max(1, total)) * 100)}%` }} /></div><p className="sub" style={{ fontSize: 13, marginTop: 6 }}>{tx("Copying {a} of {b}…", { a: prog.done, b: total })}</p></div>}
        {wmActive(settingsOf(drop).watermark) && <p className="sub" style={{ fontSize: 13 }}>{tx("Photos dropped with your logo keep it in the gallery too.")}</p>}
        <p className="sub" style={{ fontSize: 13 }}>{tx("Uses storage on your {plan} plan, like any gallery.", { plan: studio.plan || "free" })}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>{!prog && <button type="button" className="btn btn-ghost" data-dismiss onClick={onClose}>{tx("Cancel")}</button>}<button className="btn btn-primary" disabled={!!prog || !total}>{prog ? tx("Copying…") : tx("Make the gallery")}</button></div>
      </form>
    </Modal>
  );
}

// Check before sending: the guest's photos (remove any that aren't them) and the exact email or WhatsApp message,
// then Send. Used by "Check & send" on the event page and the drop page.
function GuestPreview({ g, drop, studio, photos, links, onClose, onDone }) {
  const toast = useToast();
  const [mail, setMail] = useState(null); // { to, subject, html } for email guests
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [gone, setGone] = useState(() => new Set()); // photos taken off this guest here
  const wa = g.channel === "whatsapp";
  const mine = links.filter((l) => !gone.has(l.photo_id)).map((l) => ({ l, p: photos.find((x) => x.id === l.photo_id) })).filter((x) => x.p);
  const fresh = mine.filter((x) => !x.l.sent_at);
  const n = mine.length;
  useEffect(() => {
    if (wa) return;
    let live = true;
    setMail(null); setErr("");
    callDrop("preview", { guest_id: g.id }).then((m) => live && setMail(m)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [g.id, wa, n]);
  const remove = async (pid) => {
    setBusy(pid);
    const { error } = await supabase.from("event_photo_guests").delete().eq("photo_id", pid).eq("guest_id", g.id);
    if (error) toast(nice(error)); else setGone((s) => new Set(s).add(pid));
    setBusy("");
  };
  const send = async () => {
    setBusy("send");
    try {
      if (wa) { await sendOnWhatsApp(g, drop, studio); toast(tx("WhatsApp opened for {n}. Press send there.", { n: g.first_name })); }
      else { const r = await callDrop("send", { guest_ids: [g.id] }); const v = r.results?.[g.id]; if (v !== "sent") throw new Error(v || tx("Couldn't send")); toast(tx("Sent to {n}", { n: g.first_name }), true); }
      onDone();
    } catch (e) { toast(e.message); setBusy(""); }
  };
  const close = () => { if (gone.size) onDone(false); else onClose(); };
  return (
    <Modal label={tx("Check before sending")} onClose={() => busy !== "send" && close()} wide>
      <div className="evx-pv">
        <div className="evx-pv-head">
          <div><p className="eyebrow">{tx("Check before sending")}</p><h2 className="h-l">{g.first_name}</h2><p className="sub" style={{ fontSize: 14 }}>{contactOf(g)} · {g.code}</p></div>
          <CloseBtn onClick={close} />
        </div>
        <section>
          <h3 className="evx-pv-h">{n === 1 ? tx("1 photo") : tx("{n} photos", { n })}{fresh.length && fresh.length < n ? ` · ${tx("{n} new", { n: fresh.length })}` : ""}</h3>
          <p className="sub" style={{ fontSize: 13 }}>{tx("Remove any photo that isn't {n}. It goes back to the drop page to be matched again.", { n: g.first_name })}</p>
          <div className="evx-pv-pics">{mine.map(({ l, p }) => (
            <div key={p.id} className="evx-pv-pic">
              <a href={mediaUrl(p.path)} target="_blank" rel="noopener noreferrer" aria-label={tx("Open {n}", { n: p.name })}><Pic p={p} /></a>
              {l.sent_at && <span className="evx-pv-sent">{tx("Sent")}</span>}
              {flagsOf(p).length > 0 && <span className="evx-flag inline">{flagsOf(p).map((f) => tx(FLAG_LABEL[f])).join(" · ")}</span>}
              <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => remove(p.id)}>{busy === p.id ? tx("Removing…") : tx("Not {n}", { n: g.first_name })}</button>
            </div>))}</div>
          {!n && <p className="sub">{tx("No photos left for {n}. Nothing to send.", { n: g.first_name })}</p>}
        </section>
        <section>
          <h3 className="evx-pv-h">{wa ? tx("WhatsApp message") : tx("Email")}</h3>
          {wa ? <pre className="evx-pv-wa">{waText(g, drop, studio, !!g.sent_at)}</pre>
            : err ? <p className="err">{err}</p>
            : !mail ? <p className="sub">{tx("Loading the email…")}</p>
            : <>
              <p style={{ fontSize: 14, margin: 0 }}><b>{tx("To")}:</b> {mail.to}<br /><b>{tx("Subject")}:</b> {mail.subject}</p>
              <iframe className="evx-pv-mail" title={tx("Email preview")} srcDoc={mail.html} sandbox="" />
            </>}
        </section>
        <div className="evx-pv-act">
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy === "send"}>{tx("Not yet")}</button>
          <button type="button" className="btn btn-primary" disabled={!!busy || !fresh.length || (!wa && !mail)} onClick={send}>{busy === "send" ? tx("Sending…") : wa ? tx("Looks good: open WhatsApp") : tx("Looks good: send email")}</button>
        </div>
      </div>
    </Modal>
  );
}

export function EventPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { studio, reload } = useData();
  const { setOpenGallery } = useUi();
  const toast = useToast();
  const [s, load] = useDrop(id);
  const [filter, setFilter] = useState("all");
  const [gal, setGal] = useState(false);
  const [del, setDel] = useState(false);
  const [busy, setBusy] = useState("");
  const [pv, setPv] = useState(null); // guest being checked before sending
  // Emailed links must open on the same address as the QR codes (this copy may run somewhere other than the live app)
  const base = studioBase(studio);
  useEffect(() => {
    const d = s.drop;
    if (!d || !/^https:\/\//.test(base) || settingsOf(d).link_base === base) return;
    supabase.from("event_drops").update({ settings: { ...(d.settings || {}), link_base: base } }).eq("id", d.id).then(() => {});
  }, [s.drop?.id, base]); // eslint-disable-line react-hooks/exhaustive-deps
  if (s.loading) return <div className="loading">{tx("Loading…")}</div>;
  if (s.error) return <div className="card"><p className="err">{s.error}</p><Link to="/events">{tx("Back to events")}</Link></div>;
  if (s.editor) return <Navigate to={`/events/${id}/drop`} replace />;
  if (!s.usable) return <StudioPlanPage ended />;
  const { drop, guests, photos, byPhoto, byGuest } = s;
  const gs = guests.map((g) => ({ ...g, state: guestState(g, byGuest.get(g.id)), n: (byGuest.get(g.id) || []).length }));
  const needs = photos.filter((p) => photoState(p, byPhoto.get(p.id)) === "needs").length;
  const delivered = gs.filter((g) => g.state === "delivered").length;
  const selfies = gs.filter((g) => g.route === "selfie").length;
  const shown = gs.filter((g) => filter === "all" || (filter === "code" ? g.route === "code" : g.state === filter));
  const send = async (g) => {
    setBusy(g.id);
    if (g.channel === "whatsapp") {
      try { await sendOnWhatsApp(g, drop, studio); toast(tx("WhatsApp opened for {n}. Press send there.", { n: g.first_name })); await load(); }
      catch (e) { toast(e.message); }
      return setBusy("");
    }
    try { const r = await callDrop("send", { guest_ids: [g.id] }); const v = r.results?.[g.id]; toast(v === "sent" ? tx("Link sent to {n}", { n: g.first_name }) : v || tx("Couldn't send")); await load(); }
    catch (e) { toast(e.message); }
    setBusy("");
  };
  const flip = async () => {
    const live = drop.status === "live";
    const { error } = await supabase.from("event_drops").update({ status: live ? "closed" : "live", closed_at: live ? new Date().toISOString() : null }).eq("id", drop.id);
    if (error) toast(nice(error)); else { toast(live ? tx("Sign-ups closed. You can still drop and send photos.") : tx("Sign-ups open again")); load(); }
  };
  const doDelete = async () => {
    setBusy("del");
    // The event's own logo (not the studio logo) goes with it
    const evLogo = settingsOf(drop).watermark?.logo_path;
    const dropLogo = () => { if (isEventLogo(evLogo)) supabase.storage.from("studio-assets").remove([evLogo]).catch(() => {}); };
    try { await callDrop("delete_drop", { drop_id: drop.id }); dropLogo(); toast(tx("Event deleted"), true); nav("/events"); }
    catch (e) {
      // Without the function: delete the rows and files from here (face data is cleared by the server's 24-hour backstop)
      if (/isn't deployed/.test(e.message)) {
        mediaRemove(photos.flatMap((p) => [p.path, thumbPath(p.path)]));
        const { error } = await supabase.from("event_drops").delete().eq("id", drop.id);
        if (!error) { dropLogo(); toast(tx("Event deleted"), true); return nav("/events"); }
      }
      toast(e.message); setBusy("");
    }
  };
  const chips = [["all", tx("All {n}", { n: gs.length })], ["ready", tx("Ready to send")], ["waiting", tx("Waiting for photos")], ["code", tx("No selfie")]];
  return (
    <>
      <Link className="evx-back" to="/events"><Icon name="arrow-left" />{tx("All events")}</Link>
      <div className="head">
        <div><p className="eyebrow"><Link to="/events" style={{ color: "inherit" }}>{tx("Event Drop")}</Link>{drop.event_date ? " · " + fday(drop.event_date) : ""}{drop.location ? " · " + drop.location : ""}</p><h1 className="h-l">{drop.title}</h1></div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Pill c={drop.status === "live" ? "p-success" : "p-neutral"}>{drop.status === "live" ? tx("Live · sign-ups open") : tx("Closed")}</Pill>
          <Link className="btn btn-primary" to={`/events/${drop.id}/drop`}><Icon name="download" />{tx("Open the drop page")}</Link>
          {drop.gallery_id ? <button className="btn btn-joy" onClick={() => setOpenGallery(drop.gallery_id)}><Icon name="image" />{tx("Open the gallery")}</button>
            : <button className="btn btn-joy" onClick={() => setGal(true)} disabled={!photos.length}><Icon name="image" />{tx("Turn into gallery")}</button>}
          <button className="btn btn-secondary" onClick={flip}>{drop.status === "live" ? tx("Close event") : tx("Reopen sign-ups")}</button>
          <button className="btn btn-ghost" onClick={() => setDel(true)} aria-label={tx("Delete event")} title={tx("Delete event")}><Icon name="trash" /></button>
        </div>
      </div>
      <div className="evx-stats">
        <div className="evx-stat"><div className="label">{tx("Guests signed up")}</div><div className="val">{gs.length}</div><div className="note">{tx("{a} with selfie · {b} with a guest code", { a: selfies, b: gs.length - selfies })}</div></div>
        <div className="evx-stat"><div className="label">{tx("Photos uploaded")}</div><div className="val">{photos.length}</div><div className="note">{tx("by {n} laptops", { n: new Set(photos.map((p) => p.uploaded_by)).size })}</div></div>
        <div className="evx-stat hl"><div className="label">{tx("Guests delivered")}</div><div className="val">{delivered}</div><div className="note">{tx("photos link sent")}</div></div>
        <div className="evx-stat"><div className="label">{tx("Need a hand match")}</div><div className="val">{needs}</div><div className="note">{needs ? <Link to={`/events/${drop.id}/drop?tab=all&f=needs`}>{tx("on the drop page")}</Link> : tx("All clear")}</div></div>
      </div>
      <div className="evx-grid">
        <div className="card" style={{ padding: "20px 0 8px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "0 20px" }}>
            <h2 className="h-m" style={{ fontSize: 22 }}>{tx("Guests")}</h2>
            <div className="evx-chips" role="group" aria-label={tx("Filter guests")}>{chips.map(([k, l]) => <button key={k} type="button" className="evx-chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}</div>
          </div>
          {!gs.length ? <p className="sub" style={{ padding: "8px 20px 16px" }}>{tx("No guests yet. Put the QR posters up, then scan one yourself to test.")}</p> : (
            <div className="evx-table"><table>
              <thead><tr><th>{tx("Guest")}</th><th>{tx("Code")}</th><th>{tx("Signed up")}</th><th>{tx("Route")}</th><th>{tx("Photos")}</th><th>{tx("Status")}</th><th /></tr></thead>
              <tbody>{shown.map((g) => { const [label, c] = GUEST_PILL[g.state]; return (
                <tr key={g.id}>
                  <td><b>{g.first_name}</b><div className="sub" style={{ fontSize: 12 }}>{contactOf(g)}</div></td><td>{g.code}</td><td>{ftime(g.created_at)}</td>
                  <td>{g.route === "selfie" ? (g.face_id ? tx("Selfie") : g.selfie_deleted_at ? tx("Selfie (deleted)") : tx("Selfie (not taken)")) : tx("No selfie")}</td>
                  <td>{g.n}</td>
                  <td><span title={g.send_error || ""}><Pill c={c}>{tx(label)}</Pill></span></td>
                  <td style={{ display: "flex", gap: 6 }}>
                    {g.n > 0 && (g.state === "delivered"
                      ? <button type="button" className="btn btn-ghost btn-sm" disabled={busy === g.id} onClick={() => send(g)}>{busy === g.id ? tx("Sending…") : g.channel === "whatsapp" ? tx("WhatsApp again") : tx("Resend")}</button>
                      : <button type="button" className="btn btn-primary btn-sm" onClick={() => setPv(g)}>{tx("Check & send")}</button>)}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(photosLink(g, studio)).then(() => toast(tx("Guest's photos link copied")))} aria-label={tx("Copy {n}'s photos link", { n: g.first_name })} title={tx("Copy photos link")}><Icon name="link" /></button>
                  </td>
                </tr>); })}</tbody>
            </table></div>
          )}
          <p className="sub" style={{ fontSize: 12, padding: "4px 20px 8px" }}>{tx("Selfies are never shown here. Jovita keeps only the face data needed to match, and deletes it once the guest's link is sent.")}</p>
        </div>
        <div className="evx-side">
          <div className="evx-make">
            <h2 className="h-m" style={{ fontSize: 20 }}>{drop.gallery_id ? tx("This event is a gallery") : tx("Make a gallery from this event")}</h2>
            <p style={{ fontSize: 14 }}>{drop.gallery_id ? tx("The photos were copied into a gallery. Photos you drop after that stay here.") : tx("Copies the {n} photos into a new gallery on your profile, ready to share with your client. Guests' selfies never go with it.", { n: photos.length })}</p>
            <button type="button" className="btn btn-primary" disabled={!photos.length && !drop.gallery_id} onClick={() => (drop.gallery_id ? setOpenGallery(drop.gallery_id) : setGal(true))}>{drop.gallery_id ? tx("Open the gallery") : tx("Turn into gallery")}</button>
            {drop.gallery_id && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setGal(true)}>{tx("Copy again into a new gallery")}</button>}
          </div>
          <PrintOrders drop={drop} />
          <QrCard drop={drop} studio={studio} />
          <LogoOnPhotos key={drop.id} drop={drop} onSaved={load} />
          <PromoCard key={`promo-${drop.id}`} drop={drop} onSaved={load} />
          <Editors drop={drop} />
          <Settings drop={drop} onSaved={load} />
          <div className="evx-tip"><Jo mood="hello" size={44} /><div><b>{tx("Test it first")}</b><br />{tx("Scan the selfie QR with your own phone, sign up with your email, then drop a photo of yourself on the drop page. Your link should arrive a couple of minutes later.")}</div></div>
        </div>
      </div>
      {pv && <GuestPreview g={pv} drop={drop} studio={studio} photos={photos} links={byGuest.get(pv.id) || []} onClose={() => setPv(null)} onDone={() => { setPv(null); load(); }} />}
      {gal && <ToGallery drop={drop} total={photos.length} onClose={() => setGal(false)} onDone={async (gid) => { setGal(false); await Promise.all([load(), reload()]); setOpenGallery(gid); }} />}
      {del && (
        <Modal label={tx("Delete event")} onClose={() => !busy && setDel(false)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><h2 className="h-l">{tx("Delete \"{name}\"?", { name: drop.title })}</h2><CloseBtn onClick={() => setDel(false)} /></div>
            <p className="sub">{tx("The event, its {g} guests, {p} photos and every guest's photos link are deleted for good. A gallery you made from it stays.", { g: gs.length, p: photos.length })}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><button type="button" className="btn btn-ghost" onClick={() => setDel(false)}>{tx("Cancel")}</button><button type="button" className="btn btn-danger" disabled={!!busy} onClick={doDelete}><Icon name="trash" />{busy ? tx("Deleting…") : tx("Delete event")}</button></div>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- drop page
function GuestSelect({ guests, value, onChange, id, label }) {
  const sorted = useMemo(() => [...guests].sort((a, b) => a.first_name.localeCompare(b.first_name)), [guests]);
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{tx("Pick a guest…")}</option>
      {sorted.map((g) => <option key={g.id} value={g.id}>{g.first_name} · {g.code}</option>)}
    </select>
  );
}

function Pic({ p, className }) {
  return p.has_thumb === false ? <img className={className} src={mediaUrl(p.path)} alt="" loading="lazy" /> : <img className={className} src={thumbUrl(p.path)} alt="" loading="lazy" onError={(e) => { if (!e.currentTarget.dataset.full) { e.currentTarget.dataset.full = 1; e.currentTarget.src = mediaUrl(p.path); } }} />;
}

export function DropPage() {
  const { id } = useParams();
  const { studio } = useData();
  const toast = useToast();
  const [s, load] = useDrop(id);
  const qs = new URLSearchParams(location.search);
  const [view, setView] = useState(qs.get("tab") === "all" ? "all" : "drop");
  const [me, setMe] = useState(deviceLabel());
  const [batch, setBatch] = useState([]);
  const [over, setOver] = useState(false);
  const [pickG, setPickG] = useState({});
  const [checking, setChecking] = useState(false);
  const [who, setWho] = useState("team");
  const [filter, setFilter] = useState(qs.get("f") || "all");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(60);
  const [sel, setSel] = useState(null);
  const [picking, setPicking] = useState(false); // choosing several photos to remove at once
  const [picked, setPicked] = useState(() => new Set());
  const [removing, setRemoving] = useState(false);
  const [addG, setAddG] = useState("");
  const [sending, setSending] = useState("");
  const [pv, setPv] = useState(null); // guest being checked before sending
  const input = useRef(null);
  const reloadSoon = useRef(null);
  const soon = () => { clearTimeout(reloadSoon.current); reloadSoon.current = setTimeout(load, 800); };
  useEffect(() => () => clearTimeout(reloadSoon.current), []);

  if (s.loading) return <div className="loading">{tx("Loading…")}</div>;
  if (s.error) return <div className="card"><p className="err">{s.error}</p><Link to="/events">{tx("Back to events")}</Link></div>;
  if (!s.usable) return s.editor
    ? <div className="card evx-plan"><Jo mood="sleep" size={90} /><div><h1 className="h-l">{tx("This event has ended")}</h1><p className="sub">{tx("The drop page is closed. Guests' photo links keep working until they expire.")}</p><Link to="/">{tx("Back to Today")}</Link></div></div>
    : <StudioPlanPage ended />;
  const { drop, guests, photos, byPhoto, byGuest } = s;
  const gName = (gid) => { const g = guests.find((x) => x.id === gid); return g ? `${g.first_name} · ${g.code}` : tx("Removed guest"); };
  const label = me || (s.editor ? studio.name : tx("This laptop"));
  const st = settingsOf(drop);

  // ----- upload -----
  const upload = async (raw) => {
    const files = raw.filter(isPhoto);
    if (raw.length && !files.length) return toast(tx("Only JPEG, PNG or WebP photos, please."));
    if (raw.length > files.length) toast(tx("{n} files skipped (only JPEG, PNG or WebP).", { n: raw.length - files.length }));
    // The event's logo goes into every photo before it leaves this laptop. If it can't be loaded, nothing uploads
    // (better than photos going out without it).
    let mark = null;
    const wmSet = settingsOf(drop).watermark;
    if (files.length && wmActive(wmSet)) {
      try { mark = await loadMark(wmSet, s.editor ? "" : studio.name); }
      catch (e) { return toast(tx("Nothing uploaded: {e}", { e: e.message })); }
    }
    const rows = files.map((f) => ({ key: f.name + f.size + Math.random(), name: f.name, size: f.size, url: URL.createObjectURL(f), pct: 0, state: "wait", result: "" }));
    setBatch((b) => [...b, ...rows]);
    const set = (i, patch) => setBatch((b) => b.map((x) => (x.key === rows[i].key ? { ...x, ...patch } : x)));
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        let f = files[i];
        set(i, { state: mark ? "logo" : "up" });
        try {
          if (mark) {
            try { f = await burnMark(f, mark); } catch (e) { throw new Error(tx("couldn't add the logo ({e})", { e: e.message })); }
            set(i, { state: "up" });
          }
          const ext = (f.name.split(".").pop() || "jpg").toLowerCase();
          const t = await makeThumb(f);
          const prog = (n) => set(i, { pct: Math.round((n / f.size) * 95) });
          let path, ups;
          if (s.editor) {
            // An invited editor: the server signs upload links into the owner's event folder
            const fx = (await callDrop("sign_upload", { drop_id: drop.id, files: [{ ext, thumb: !!t.blob }] })).files[0];
            path = fx.path;
            ups = [putSigned(fx.url, f, f.type || "image/jpeg", prog)];
            if (t.blob && fx.thumb_url) ups.push(putSigned(fx.thumb_url, t.blob, "image/jpeg"));
          } else {
            path = `${drop.studio_id}/events/${drop.id}/${crypto.randomUUID()}.${ext}`;
            ups = [mediaPut(path, f, f.type || "image/jpeg", prog)];
            if (t.blob) ups.push(mediaPut(thumbPath(path), t.blob, "image/jpeg"));
          }
          const [r1, r2] = await Promise.all(ups);
          if (r1.error || r2?.error) throw r1.error || r2.error;
          const { data: row, error } = await supabase.from("event_photos").insert({ drop_id: drop.id, studio_id: drop.studio_id, path, name: f.name, bytes: f.size + (t.blob?.size || 0), width: t.width, height: t.height, has_thumb: !!t.blob, uploaded_by: label }).select("id").single();
          if (error) throw error;
          set(i, { state: "match", pct: 100 });
          let result = "";
          try { const r = await callDrop("match", { photo_ids: [row.id] }); const v = r.results?.[row.id]; result = typeof v === "number" ? (v ? "matched:" + v : "needs") : "needs"; }
          catch { result = "needs"; }
          set(i, { state: "done", result, id: row.id });
          soon();
        } catch (e) { set(i, { state: "fail", result: e.message }); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
    load();
  };
  const onDrop = async (e) => { e.preventDefault(); setOver(false); upload(await filesFromDrop(e.dataTransfer)); };

  // ----- matching by hand -----
  const assign = async (pid, gid) => {
    if (!gid) return toast(tx("Pick a guest first."));
    const { error } = await supabase.from("event_photo_guests").upsert({ photo_id: pid, guest_id: gid, drop_id: drop.id, studio_id: drop.studio_id, how: "hand" }, { onConflict: "photo_id,guest_id", ignoreDuplicates: true });
    if (error) return toast(nice(error));
    await supabase.from("event_photos").update({ match_state: "done", note: "" }).eq("id", pid);
    setPickG((m) => ({ ...m, [pid]: "" })); setAddG(""); load();
  };
  const clearFlags = async (pid) => { const { error } = await supabase.from("event_photos").update({ flags: [] }).eq("id", pid); if (error) toast(nice(error)); else load(); };
  const unlink = async (pid, gid) => { const { error } = await supabase.from("event_photo_guests").delete().eq("photo_id", pid).eq("guest_id", gid); if (error) toast(nice(error)); else load(); };
  const removePhoto = async (p) => {
    if (s.editor) { try { await callDrop("remove_photo", { photo_id: p.id }); setSel(null); toast(tx("Photo removed")); load(); } catch (e) { toast(e.message); } return; }
    const { error } = await supabase.from("event_photos").delete().eq("id", p.id);
    if (error) return toast(nice(error));
    mediaRemove([p.path, thumbPath(p.path)]); setSel(null); toast(tx("Photo removed")); load();
  };
  const togglePick = (pid) => setPicked((old) => { const n = new Set(old); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const stopPicking = () => { setPicking(false); setPicked(new Set()); };
  const removePicked = async () => {
    const ids = [...picked];
    if (!ids.length) return;
    if (!window.confirm(ids.length === 1 ? tx("Remove 1 photo? It also leaves the guest's link if it was sent. This can't be undone.") : tx("Remove {n} photos? They also leave the guests' links if they were sent. This can't be undone.", { n: ids.length }))) return;
    setRemoving(true);
    let gone = 0;
    if (s.editor) {
      for (const pid of ids) { try { await callDrop("remove_photo", { photo_id: pid }); gone++; } catch (e) { toast(e.message); break; } }
    } else {
      const rows = photos.filter((p) => picked.has(p.id));
      for (let i = 0; i < rows.length; i += 100) {
        const part = rows.slice(i, i + 100);
        const { error } = await supabase.from("event_photos").delete().in("id", part.map((p) => p.id));
        if (error) { toast(nice(error)); break; }
        mediaRemove(part.flatMap((p) => [p.path, thumbPath(p.path)]));
        gone += part.length;
      }
    }
    setRemoving(false);
    if (gone) toast(gone === 1 ? tx("1 photo removed") : tx("{n} photos removed", { n: gone }));
    if (picked.has(sel)) setSel(null);
    stopPicking(); load();
  };
  const all = photos.map((p) => ({ ...p, state: photoState(p, byPhoto.get(p.id)), ls: byPhoto.get(p.id) || [] }));
  const needList = all.filter((p) => p.state === "needs");
  const checkAgain = async () => {
    setChecking(true);
    const ids = needList.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 5) { try { await callDrop("match", { photo_ids: ids.slice(i, i + 5) }); } catch (e) { toast(e.message); break; } }
    setChecking(false); load();
  };

  // ----- sending -----
  const ready = guests.map((g) => ({ ...g, ls: byGuest.get(g.id) || [] })).map((g) => ({ ...g, state: guestState(g, g.ls) })).filter((g) => g.state === "ready" || g.state === "problem");
  const dueIn = (g) => {
    const last = Math.max(...g.ls.filter((l) => !l.sent_at).map((l) => new Date(l.created_at).getTime()));
    const sec = Math.round((last + st.send_after_minutes * 60000 - Date.now()) / 1000);
    return sec > 0 ? tx("sends in {m} min {s} s", { m: Math.floor(sec / 60), s: sec % 60 }) : tx("sending soon");
  };
  const sendWa = async (g) => {
    setSending(g.id);
    try { await sendOnWhatsApp(g, drop, studio); toast(tx("WhatsApp opened for {n}. Press send there.", { n: g.first_name })); }
    catch (e) { toast(e.message); }
    setSending(""); load();
  };
  const sendNow = async (gid) => {
    setSending(gid);
    try { const r = await callDrop("send", { guest_ids: [gid] }); const v = r.results?.[gid]; toast(v === "sent" ? tx("Link sent") : v || tx("Couldn't send")); }
    catch (e) { toast(e.message); }
    setSending(""); load();
  };

  // ----- all uploads -----
  const scope = who === "mine" ? all.filter((p) => p.uploaded_by === label) : all;
  const inF = (p, k) => (k === "all" ? true : k === "needs" ? p.state === "needs" || p.state === "checking" : k === "flagged" ? flagsOf(p).length > 0 : p.state === k);
  const count = (k) => scope.filter((p) => inF(p, k)).length;
  const ql = q.trim().toLowerCase();
  const list = scope.filter((p) => inF(p, filter)
    && (!ql || p.name.toLowerCase().includes(ql) || p.ls.some((l) => gName(l.guest_id).toLowerCase().includes(ql))));
  const selP = all.find((p) => p.id === sel) || null;

  const done = batch.filter((b) => b.state === "done");
  const bytes = batch.reduce((n, b) => n + b.size, 0);
  const matchedN = done.filter((b) => b.result.startsWith("matched")).length;

  return (
    <>
      {s.editor
        ? <Link className="evx-back" to="/events"><Icon name="arrow-left" />{tx("All events")}</Link>
        : <Link className="evx-back" to={`/events/${drop.id}`}><Icon name="arrow-left" />{tx("Back to {t}", { t: drop.title })}</Link>}
      <div className="head">
        <div><p className="eyebrow"><Link to="/events" style={{ color: "inherit" }}>{tx("Event Drop")}</Link> › {s.editor ? drop.title : <Link to={`/events/${drop.id}`} style={{ color: "inherit" }}>{drop.title}</Link>}</p>
          <h1 className="h-l">{view === "drop" ? tx("Drop finished photos") : tx("All uploads")}</h1></div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <label className="sub" style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>{tx("This laptop is")}
            <input value={me} placeholder={tx("e.g. Laptop A")} onChange={(e) => { setMe(e.target.value); setDeviceLabel(e.target.value); }} style={{ width: 120, height: 36, border: "1px solid var(--line-strong)", borderRadius: 8, padding: "0 8px", background: "var(--surface)" }} /></label>
          <div className="evx-seg" role="group" aria-label={tx("View")}>
            <button type="button" aria-pressed={view === "drop"} onClick={() => setView("drop")}>{tx("Drop photos")}</button>
            <button type="button" aria-pressed={view === "all"} onClick={() => setView("all")}>{tx("All uploads")} ({photos.length})</button>
          </div>
        </div>
      </div>

      {view === "drop" && (
        <div className="evx-grid">
          <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
            <div className={`evx-drop${over ? " over" : batch.length && batch.every((b) => b.state === "done") ? " ok" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
              <Jo mood="hello" size={110} />
              <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 380 }}>
                <h2>{tx("Drag JPEGs or a whole folder here")}</h2>
                <p className="sub">{tx("Jo matches each photo to its guest as it lands. Group shots go to everyone in them. Guest code cards in the picture are read too, and blurry or eyes-closed shots are flagged for you to check.")}</p>
                <div><button type="button" className="btn btn-primary" onClick={() => input.current?.click()}><Icon name="plus" />{tx("Choose files")}</button></div>
                <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { upload([...e.target.files]); e.target.value = ""; }} />
              </div>
            </div>
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", paddingBottom: 8 }}>
                <h2 className="h-m" style={{ fontSize: 22 }}>{tx("This batch")}</h2>
                <span className="sub" style={{ fontSize: 14 }}>{batch.length ? tx(batch.length === 1 ? "{n} file · {mb} · {a} matched, {b} to check" : "{n} files · {mb} · {a} matched, {b} to check", { n: batch.length, mb: mb(bytes), a: matchedN, b: done.length - matchedN }) : tx("Waiting for files")}</span>
              </div>
              {!batch.length && <p className="sub" style={{ fontSize: 14, padding: "12px 0" }}>{tx("Nothing uploaded yet from this laptop. Drop files above to see each one match.")}</p>}
              {[...batch].reverse().map((b) => (
                <div key={b.key} className="evx-file">
                  <img src={b.url} alt="" />
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{b.name}</div>
                    <div className="evx-bar"><i style={{ width: `${b.pct}%` }} /></div>
                    <div className="sub" style={{ fontSize: 13, marginTop: 4 }}>{mb(b.size)} · {b.state === "wait" ? tx("waiting") : b.state === "logo" ? tx("adding your logo…") : b.state === "up" ? tx("uploading") : b.state === "match" ? tx("finding faces…") : b.state === "fail" ? tx("didn't upload: {e}", { e: b.result }) : tx("uploaded")}</div>
                  </div>
                  {b.state === "done" && (b.result.startsWith("matched")
                    ? <Pill c="p-success">{(byPhoto.get(b.id) || []).map((l) => gName(l.guest_id).split(" · ")[0]).join(", ") || tx("Matched")}</Pill>
                    : <Pill c="p-warning">{tx("Needs a match")}</Pill>)}
                  {b.state === "done" && (() => { const fp = photos.find((x) => x.id === b.id); return flagsOf(fp).length ? <span className="evx-flag inline">{flagsOf(fp).map((f) => tx(FLAG_LABEL[f])).join(" · ")}</span> : null; })()}
                  {b.state === "fail" && <Pill c="p-danger">{tx("Failed")}</Pill>}
                </div>
              ))}
            </div>
          </div>
          <div className="evx-side">
            <div className="card" style={{ border: "2px solid var(--marigold)", display: "flex", flexDirection: "column", gap: 12 }}>
              <h2 className="h-m" style={{ fontSize: 20 }}>{tx("Needs a match · {n}", { n: needList.length })}</h2>
              <p className="sub" style={{ fontSize: 14 }}>{tx("Pick the guest by name or guest code. Photos with no clear face, or of guests without a selfie, land here.")}</p>
              {needList.slice(0, 25).map((p) => (
                <div key={p.id} className="evx-match">
                  <a href={mediaUrl(p.path)} target="_blank" rel="noreferrer" aria-label={tx("Open {n}", { n: p.name })}><Pic p={p} /></a>
                  <div style={{ flex: "1 1 120px", minWidth: 0 }}><div style={{ fontWeight: 600, fontSize: 14, overflowWrap: "anywhere" }}>{p.name}</div><div className="sub" style={{ fontSize: 13 }}>{p.note || tx("No guest found")}</div></div>
                  <GuestSelect guests={guests} value={pickG[p.id] || ""} onChange={(v) => setPickG((m) => ({ ...m, [p.id]: v }))} label={tx("Choose guest for {n}", { n: p.name })} />
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => assign(p.id, pickG[p.id])}>{tx("Assign")}</button>
                </div>
              ))}
              {needList.length > 25 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setView("all"); setFilter("needs"); }}>{tx("See all {n}", { n: needList.length })}</button>}
              {!needList.length ? <p style={{ fontSize: 14, color: "var(--success)", fontWeight: 600 }}>{tx("All photos matched.")}</p>
                : <button type="button" className="btn btn-secondary btn-sm" disabled={checking} onClick={checkAgain}>{checking ? tx("Checking…") : tx("Check again (new selfies may have come in)")}</button>}
            </div>
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h2 className="h-m" style={{ fontSize: 20 }}>{tx("Ready to send")}</h2>
              <p className="sub" style={{ fontSize: 14 }}>{st.auto_send ? tx("Auto-send is on: each email guest gets their link {m} minutes after their last photo. WhatsApp guests: press Send on WhatsApp.", { m: st.send_after_minutes }) : tx("Nothing goes out on its own. Press Check & send to see each guest's photos and message first.")}</p>
              {!ready.length && <p className="sub" style={{ fontSize: 14 }}>{tx("Nobody waiting.")}</p>}
              {ready.map((g) => (
                <div key={g.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, borderTop: "1px solid var(--line)", paddingTop: 10, fontSize: 14 }}>
                  <div><b>{g.first_name}</b><div className="sub" style={{ fontSize: 13 }}>{g.state === "problem" ? tx("Couldn't send: {e}", { e: g.send_error }) : `${g.ls.length === 1 ? tx("1 photo") : tx("{n} photos", { n: g.ls.length })} · ${g.route === "code" ? tx("no selfie") : tx("selfie")}${g.channel === "whatsapp" ? " · " + tx("WhatsApp") : st.auto_send ? " · " + dueIn(g) : ""}`}</div></div>
                  <button type="button" className="btn btn-primary btn-sm" disabled={g.channel === "whatsapp" ? !g.whatsapp : !g.email} onClick={() => setPv(g)}>{tx("Check & send")}</button>
                </div>
              ))}
            </div>
            {wmActive(st.watermark) && (
              <div className="card evx-wm-on">
                <span className="evx-wm-chip">{st.watermark.kind === "logo" ? <img src={logoUrl(st.watermark.logo_path)} alt="" /> : <Icon name="lock" />}</span>
                <div style={{ minWidth: 0 }}><b>{st.watermark.kind === "logo" ? tx("Your logo goes on every photo") : tx("\"{t}\" goes on every photo", { t: st.watermark.text || (s.editor ? "©" : studio.name) })}</b>
                  <div className="sub" style={{ fontSize: 13 }}>{tx("Added on this laptop as each photo uploads.")}{!s.editor && <> <Link to={`/events/${drop.id}?logo=1`}>{tx("Change it")}</Link></>}</div></div>
              </div>)}
            <div className="evx-tip"><div><b>{tx("How to export")}</b><br />{tx("JPEG, long edge about 3,000 px, sRGB. Keep the original file names.")}</div></div>
          </div>
        </div>
      )}

      {view === "all" && (
        <>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <div className="evx-seg" role="group" aria-label={tx("Whose uploads")}>
              <button type="button" aria-pressed={who === "mine"} onClick={() => setWho("mine")}>{tx("My uploads")}</button>
              <button type="button" aria-pressed={who === "team"} onClick={() => setWho("team")}>{tx("Whole team")}</button>
            </div>
          </div>
          <div className="evx-stats">
            <div className="evx-stat"><div className="label">{who === "mine" ? tx("You uploaded") : tx("Team uploaded")}</div><div className="val">{scope.length}</div><div className="note">{who === "mine" ? tx("of {n} for this event", { n: photos.length }) : tx("{n} laptops", { n: new Set(photos.map((p) => p.uploaded_by)).size })}</div></div>
            <div className="evx-stat"><div className="label">{tx("Matched, not sent")}</div><div className="val" style={{ color: "var(--info)" }}>{count("matched")}</div><div className="note">{tx("Send on their own")}</div></div>
            <div className="evx-stat"><div className="label">{tx("Sent to guests")}</div><div className="val" style={{ color: "var(--success)" }}>{count("sent")}</div><div className="note">{tx("In their links")}</div></div>
            <div className="evx-stat"><div className="label">{tx("Needs a match")}</div><div className="val" style={{ color: "var(--warning)" }}>{count("needs")}</div><div className="note">{count("needs") ? tx("Waiting for you") : tx("All clear")}</div></div>
          </div>
          <div className="evx-grid">
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div className="evx-chips" role="group" aria-label={tx("Filter photos")}>
                  {[["all", tx("All {n}", { n: scope.length })], ["needs", tx("Needs a match {n}", { n: count("needs") })], ["matched", tx("Matched, not sent {n}", { n: count("matched") })], ["sent", tx("Sent {n}", { n: count("sent") })], ["flagged", tx("Blurry or eyes closed {n}", { n: count("flagged") })]].map(([k, l]) => (
                    <button key={k} type="button" className="evx-chip" aria-pressed={filter === k} onClick={() => { setFilter(k); setShown(60); }}>{l}</button>))}
                </div>
                <label className="search" style={{ minWidth: 220 }}><Icon name="search" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx("Search guest, code or file")} aria-label={tx("Search guest, code or file")} /></label>
              </div>
              {list.length > 0 && (picking ? (
                <div className="evx-pickbar" role="group" aria-label={tx("Remove several photos")}>
                  <b>{picked.size === 1 ? tx("1 selected") : tx("{n} selected", { n: picked.size })}</b>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set(list.slice(0, shown).map((p) => p.id)))}>{tx("Select all shown")}</button>
                  {picked.size > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set())}>{tx("Clear")}</button>}
                  <span className="spacer" />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={stopPicking} disabled={removing}>{tx("Done")}</button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={removePicked} disabled={!picked.size || removing}><Icon name="trash" />{removing ? tx("Removing…") : picked.size > 1 ? tx("Remove {n} photos", { n: picked.size }) : tx("Remove photo")}</button>
                </div>
              ) : (
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}><Icon name="check" />{tx("Select photos")}</button>
                </div>
              ))}
              {!list.length ? <p className="sub" style={{ fontSize: 14, padding: "12px 0" }}>{tx("No photos here yet.")}</p> : (
                <div className="evx-tiles">{list.slice(0, shown).map((p) => { const [pl, pc] = PHOTO_PILL[p.state]; const names = p.ls.map((l) => gName(l.guest_id).split(" · ")[0]); return (
                  <button key={p.id} type="button" className={`evx-tile${picking ? (picked.has(p.id) ? " on picked" : "") : sel === p.id ? " on" : ""}`} aria-pressed={picking ? picked.has(p.id) : undefined}
                    onClick={() => { if (picking) return togglePick(p.id); setSel(p.id); setAddG(""); }} aria-label={`${p.name}, ${names.join(", ") || tx("not matched yet")}, ${tx(pl)}`}>
                    <div className="pic"><Pic p={p} />{picking && <span className="evx-tick" aria-hidden="true">{picked.has(p.id) && <Icon name="check" />}</span>}<Pill c={pc}>{tx(pl)}</Pill>{flagsOf(p).length > 0 && <span className="evx-flag">{flagsOf(p).map((f) => tx(FLAG_LABEL[f])).join(" · ")}</span>}</div>
                    <div className="who">{names.join(", ") || tx("Not matched yet")}</div>
                    <div className="meta">{p.name} · {ftime(p.created_at)}</div>
                  </button>); })}</div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 14 }} className="sub">
                <span>{tx("Showing {a} of {b}, newest first", { a: Math.min(shown, list.length), b: list.length })}</span>
                {shown < list.length && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShown((n) => n + 60)}>{tx("Load more")}</button>}
              </div>
            </div>
            <div className="evx-side">
              {selP ? (() => { const [pl, pc] = PHOTO_PILL[selP.state]; return (
                <div className="card evx-sel" style={{ border: "2px solid var(--marigold)", display: "flex", flexDirection: "column", gap: 12 }}>
                  <div className="big"><Pic p={selP} /></div>
                  <div><b style={{ fontSize: 18 }}>{selP.ls.map((l) => gName(l.guest_id)).join(", ") || tx("Not matched yet")}</b><div className="sub" style={{ fontSize: 14 }}>{selP.name} · {mb(selP.bytes)}</div></div>
                  <div className="evx-dl">
                    <span>{tx("Status")}</span><span><Pill c={pc}>{tx(pl)}</Pill></span>
                    <span>{tx("Uploaded")}</span><span>{ftime(selP.created_at)} · {selP.uploaded_by || tx("a laptop")}</span>
                    <span>{tx("Matched by")}</span><span>{selP.ls.length ? selP.ls.map((l) => (l.how === "face" ? tx("Face match, {n}%", { n: l.similarity }) : l.how === "code" ? tx("Guest code") : tx("By hand"))).join(", ") : selP.note || tx("Waiting for you")}</span>
                    <span>{tx("Sent")}</span><span>{selP.ls.some((l) => l.sent_at) ? ftime(selP.ls.find((l) => l.sent_at).sent_at) : tx("Not yet")}</span>
                    {flagsOf(selP).length > 0 && <><span>{tx("Check")}</span><span style={{ color: "var(--warning)", fontWeight: 600 }}>{flagsOf(selP).map((f) => tx(FLAG_LABEL[f])).join(" · ")}</span></>}
                  </div>
                  {flagsOf(selP).length > 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => clearFlags(selP.id)}><Icon name="check" />{tx("Looks fine, clear the flag")}</button>}
                  {selP.ls.map((l) => (
                    <div key={l.guest_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 14 }}>
                      <span>{gName(l.guest_id)}</span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => unlink(selP.id, l.guest_id)}><Icon name="x" />{tx("Not them")}</button>
                    </div>))}
                  <div className="evx-match" style={{ borderTop: 0, paddingTop: 0 }}>
                    <GuestSelect guests={guests} value={addG} onChange={setAddG} id="evx-add" label={tx("Add a guest to this photo")} />
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => assign(selP.id, addG)}>{selP.ls.length ? tx("Add guest") : tx("Assign")}</button>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => removePhoto(selP)}><Icon name="trash" />{tx("Remove photo")}</button>
                  <p className="sub" style={{ fontSize: 13 }}>{tx("A photo that's already sent stays in the guest's link until you remove it here.")}</p>
                </div>); })()
                : <div className="evx-tip"><Jo mood="hello" size={44} /><div><b>{tx("Jo's tip")}</b><br />{tx("Tap a photo to see who's in it. Clear the Needs a match ones, then the whole event can become a gallery from the event page.")}</div></div>}
            </div>
          </div>
        </>
      )}
      {pv && <GuestPreview g={pv} drop={drop} studio={studio} photos={photos} links={byGuest.get(pv.id) || []} onClose={() => setPv(null)} onDone={() => { setPv(null); load(); }} />}
    </>
  );
}
