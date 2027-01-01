import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../supabase";
import { GalleryPreview, downloadUrl, isRaw, isVideo, publicUrl, thumbUrl } from "../components/GalleryEditor";
import Slideshow from "../components/Slideshow";
import { wmProps } from "../lib/watermark";
import StudioLogo from "../components/StudioLogo";
import Icon, { Mark } from "../components/Icon";
import { tx, txn } from "../lib/i18n";
import { fdate } from "../lib/format";
import { LangSwitch } from "../components/Lang";
import { manyToPhotos, photoFile, photosAppOk, toPhotos, usePhotosApp } from "../lib/savePhotos";

// Who's viewing: the invited email, or a private id kept in this browser
const VKEY = "jv-viewer";
const readLS = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
function viewerId(g) {
  if (g?.share) return readLS("jv-guest-email").toLowerCase();   // guests on a shared selection: their email
  if (g?.viewer?.email) return String(g.viewer.email).toLowerCase();
  let v = readLS(VKEY);
  if (!v) { v = "v-" + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now()); writeLS(VKEY, v); }
  return v;
}

const DEF_DESIGN = { cover: "center", font: "sans", palette: "light", grid: { style: "vertical", size: "regular", spacing: "regular" } };

// What a client (or anyone you invited) sees at /g/<link>. Opening it records the view for that person.
export default function ClientGallery({ token: given }) {
  const params = useParams();
  const token = given || params.token;
  const [state, setState] = useState({ loading: true });
  const [, setW] = useState(0);
  useEffect(() => { const f = () => setW(window.innerWidth); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [setId, setSetId] = useState("all");
  const [open, setOpen] = useState(-1);
  const [pass, setPass] = useState("");          // the password that opened it, for hearts and notes
  const [mine, setMine] = useState(new Set());   // my favourites
  const [notes, setNotes] = useState([]);
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [name, setName] = useState(readLS("jv-viewer-name"));
  const [ask, setAsk] = useState(null);          // waiting for a name before saving a heart or note
  const [note, setNote] = useState("");
  const [panel, setPanel] = useState(false);
  const [pin, setPin] = useState(() => readLS("jv-gpin-" + token));
  const [pinAsk, setPinAsk] = useState(null);     // waiting for the download PIN
  const [zipping, setZipping] = useState(null);   // { done, total }
  const [guest, setGuest] = useState(() => readLS("jv-guest-email"));
  const [email, setEmail] = useState(() => readLS("jv-guest-email") || readLS("jv-visitor-email"));
  const [vemail, setVemail] = useState(() => readLS("jv-visitor-email")); // a visitor on the open link gives their email before downloading
  const [askEmail, setAskEmail] = useState(false);
  const [shareLink, setShareLink] = useState(null); // { step: "name" | "link", title, url, copied, busy } for "Share my selection"
  const [shareInfo, setShareInfo] = useState(null); // the client's own shared selection and the picks sent back
  const [replyView, setReplyView] = useState(null); // showing one person's picks
  const [sendBack, setSendBack] = useState(null);   // guest: { msg, busy, sent }

  const forget = useCallback(() => { try { localStorage.removeItem("jv-gpw-" + token); } catch { /* fine */ } }, [token]);
  const load = useCallback(async (password, tried = false) => {
    setState((s) => ({ ...s, loading: true }));
    const { data, error } = await supabase.rpc("open_gallery", { p_token: token, p_password: password || null });
    if (error) return setState({ error: "missing" });
    if (!data) return setState({ error: "missing" });
    if (data.error === "password" && password && !tried) { forget(); return load("", true); }
    if (data.error) return setState({ error: data.error, title: data.title, cover: data.cover_path, date: data.event_date, studio: data.studio, needs: data.needs || [], tried: !!password });
    // Remember the password on this device, so a refresh never asks again
    if (password) writeLS("jv-gpw-" + token, password);
    setPass(password || "");
    setState({ g: data });
  }, [token, forget]);
  useEffect(() => { load(readLS("jv-gpw-" + token) || undefined); }, [load, token]);

  const g = state.g;
  const d = useMemo(() => g && ({
    title: g.title, event_date: g.event_date, cover_path: g.cover_path,
    sets: Array.isArray(g.sets) && g.sets.length ? g.sets : [{ id: "highlights", name: tx("Highlights") }],
    design: { ...DEF_DESIGN, ...(g.design || {}), grid: { ...DEF_DESIGN.grid, ...(g.design?.grid || {}) } },
  }), [g]);
  // Opened from the "picks sent back" email (?sel=<share link>): pick up the selection on this device too
  const [adopted, setAdopted] = useState(0);
  useEffect(() => {
    const sel = new URLSearchParams(location.search).get("sel");
    if (!g || g.share || g.viewer?.email || !sel || !/^[0-9a-f-]{36}$/i.test(sel)) return;
    supabase.rpc("gallery_share_owner", { p_token: token, p_password: pass || null, p_share: sel }).then(({ data }) => {
      if (data && data !== readLS(VKEY)) { writeLS(VKEY, data); setAdopted((n) => n + 1); }
    }).catch(() => {});
  }, [g, token, pass]);
  const vid = useMemo(() => (g ? viewerId(g) : ""), [g, guest, adopted]); // eslint-disable-line react-hooks/exhaustive-deps
  const shared = !!g?.share;
  const dl0 = g?.download || {};
  const favOn = g && g.favorite?.on !== false;
  const loadFeedback = useCallback(async () => {
    if (!g || !vid) return;
    const { data } = await supabase.rpc("gallery_feedback", { p_token: token, p_password: pass || null, p_viewer: vid });
    if (data) { setMine(new Set(data.favorites || [])); setNotes(data.comments || []); }
  }, [g, token, pass, vid]);
  useEffect(() => { loadFeedback(); }, [loadFeedback]);
  const loadShare = useCallback(async () => {
    if (!g || !vid || g.share) return;
    const { data } = await supabase.rpc("gallery_share_info", { p_token: token, p_password: pass || null, p_viewer: vid }).then((r) => r, () => ({}));
    setShareInfo(data || null);
  }, [g, token, pass, vid]);
  useEffect(() => { loadShare(); }, [loadShare]);
  const [autoOpened, setAutoOpened] = useState(false);
  useEffect(() => {
    if (autoOpened || !shareInfo?.replies?.length || !new URLSearchParams(location.search).get("sel")) return;
    setAutoOpened(true);
    const r = shareInfo.replies[0];
    if (r.picks.length) viewReply(r);
  }, [shareInfo, autoOpened]); // eslint-disable-line react-hooks/exhaustive-deps
  const replyPicks = useMemo(() => new Set(shareInfo?.replies?.find((r) => r.id === replyView)?.picks || []), [shareInfo, replyView]);
  const photos = useMemo(() => (g?.photos || []).filter((p) => (setId === "all" || p.set_id === setId) && (!onlyFavs || mine.has(p.id)) && (!replyView || replyPicks.has(p.id))), [g, setId, onlyFavs, mine, replyView, replyPicks]);
  const noteCount = useMemo(() => notes.reduce((m, c) => ({ ...m, [c.photo_id]: (m[c.photo_id] || 0) + 1 }), {}), [notes]);
  const who = g?.viewer?.name || name;
  // Slideshow: Pro and Studio galleries only, photos in the current view (videos skipped)
  const [show, setShow] = useState(false);
  const slides = useMemo(() => photos.filter((p) => !isVideo(p.path)), [photos]);
  // iPhone/iPad: downloads go into Photos through the share sheet. The open photo is fetched ahead, so Download works on the first tap.
  const toPhotosApp = useMemo(() => usePhotosApp(), []);
  const ready = useRef(new Map()); // photo id → File
  const [howSave, setHowSave] = useState(null); // iPhone "Download all": { n, pick(choice) } → Photos or a zip file
  useEffect(() => {
    const p = photos[open];
    if (!toPhotosApp || !dl0.on || !p || !photosAppOk(p) || isVideo(p.path) || ready.current.has(p.id)) return;
    photoFile(p).then((f) => { ready.current.set(p.id, f); if (ready.current.size > 6) ready.current.delete(ready.current.keys().next().value); }).catch(() => {});
  }, [open, photos, toPhotosApp, dl0.on]);
  const canShow = g?.studio?.branded === true && slides.length > 1;
  // Tell the studio someone opened the gallery (not when the studio itself is looking)
  const viewKey = g ? String(g.viewer?.email || (shared ? guest : vemail) || vid || "").toLowerCase() : "";
  useEffect(() => {
    if (!g || !viewKey) return;
    let live = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!live || data?.session) return;
      supabase.rpc("gallery_log_view", { p_token: token, p_password: pass || null, p_viewer: viewKey, p_name: who || "" }).then(() => {}, () => {});
    });
    return () => { live = false; };
  }, [g?.title, viewKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Guests on a shared selection give a name and email, so the studio sees exactly who picked what
  const needName = (fn) => (shared ? (guest && name ? fn(name, guest) : setAsk(() => fn)) : who ? fn(who) : setAsk(() => fn));
  const toggleFav = (p) => needName(async (nm, em) => {
    const was = mine.has(p.id);
    setMine((m) => { const n = new Set(m); was ? n.delete(p.id) : n.add(p.id); return n; });
    const { error } = await supabase.rpc("gallery_toggle_favorite", { p_token: token, p_password: pass || null, p_photo: p.id, p_viewer: em || vid, p_name: nm });
    if (error) { setMine((m) => { const n = new Set(m); was ? n.add(p.id) : n.delete(p.id); return n; }); window.alert?.(error.message); }
  });
  // Downloads: check they're allowed (and the PIN), record who downloaded what, then save the file(s)
  const clearance = async (args, pinTry, nm, em) => {
    const { data, error } = await supabase.rpc("gallery_log_download", { p_token: token, p_password: pass || null, p_pin: pinTry ?? pin ?? null, p_viewer: em || vid, p_name: nm || who || "", ...args });
    if (error) return "ok"; // before the update is run, don't block downloads
    return data;
  };
  // Downloads record the person's email, so the studio sees exactly who downloaded what
  const needEmail = (fn) => {
    const em = g?.viewer?.email || (shared ? guest : vemail);
    if (em && (shared ? name : who)) return fn(shared ? name : who, String(em).toLowerCase());
    setAskEmail(true); setAsk(() => fn);
  };
  // The first download by an email adds them to the studio's Clients (as a lead), once per browser
  const addToClients = (nm, em) => {
    const k = "jv-dl-added-" + token;
    if (!em || readLS(k) === em) return;
    writeLS(k, em);
    supabase.rpc("gallery_add_downloader", { p_token: token, p_password: pass || null, p_email: em, p_name: nm || "" }).then(() => {}, () => {});
  };
  const withPin = (args, go) => needEmail(async (nm, em) => {
    const res = await clearance(args, undefined, nm, em);
    if (res === "ok" || res === "pin") addToClients(nm, em);
    if (res === "ok") return go();
    if (res === "pin") return setPinAsk(() => async (p2) => { const r2 = await clearance(args, p2, nm, em); if (r2 === "ok") { setPin(p2); writeLS("jv-gpin-" + token, p2); setPinAsk(null); go(); } else return tx("That PIN didn't work. Ask your photographer for it."); });
    window.alert?.(tx("Downloads are switched off for this gallery."));
  });
  const saveOne = (p) => withPin({ p_photo: p.id, p_kind: "photo", p_files: 1, p_label: p.name || "" }, async () => {
    if (toPhotosApp && photosAppOk(p)) {
      try { await toPhotos([ready.current.get(p.id) || await photoFile(p)], tx("Your photo is ready")); }
      catch (e) { window.alert?.(e.message); }
      return;
    }
    const a = document.createElement("a"); a.href = downloadUrl(p.path, p.name || undefined); a.download = p.name || ""; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
  });
  const saveZip = (list, label) => withPin({ p_photo: null, p_kind: "zip", p_files: list.length, p_label: label }, async () => {
    // iPhone/iPad: into Photos, 30 at a time, instead of a zip that can only go to Files (RAW files still come as a zip)
    const choice = toPhotosApp && list.some(photosAppOk)
      ? await new Promise((pick) => setHowSave({ n: list.length, pick: (c) => { setHowSave(null); pick(c); } }))
      : "zip";
    if (choice === "cancel") return;
    if (choice === "photos") {
      setZipping({ done: 0, total: list.filter(photosAppOk).length });
      try { await manyToPhotos(list, (done, total) => setZipping({ done, total })); }
      catch (e) { window.alert?.(tx("The download stopped: {err}", { err: e.message })); }
      setZipping(null);
      list = list.filter((p) => !photosAppOk(p));
      if (!list.length) return;
    }
    const { downloadZip } = await import("client-zip");
    const base = (d.title || "Gallery").replace(/[^\w\- ]+/g, "").trim() || "Gallery";
    const used = new Map();
    const uniq = (n) => { const k = n.toLowerCase(); const c = used.get(k) || 0; used.set(k, c + 1); return c ? n.replace(/(\.[^.]+)?$/, ` (${c})$1`) : n; };
    setZipping({ done: 0, total: list.length });
    async function* files() {
      let i = 0;
      for (const p of list) {
        const res = await fetch(publicUrl(p.path));
        if (res.ok) yield { name: uniq(p.name || `photo-${i + 1}.${String(p.path).split(".").pop()}`), input: res };
        setZipping({ done: ++i, total: list.length });
      }
    }
    try {
      const name = `${base}${label && label !== tx("All photos") ? " - " + label : ""}.zip`;
      if (window.showSaveFilePicker) {
        // Chrome/Edge: write straight to disk, so even very big galleries work
        let handle;
        try { handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: "Zip", accept: { "application/zip": [".zip"] } }] }); } catch { setZipping(null); return; }
        await downloadZip(files()).body.pipeTo(await handle.createWritable());
      } else {
        const blob = await downloadZip(files()).blob();
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      }
    } catch (e) { window.alert?.(tx("The download stopped: {err}", { err: e.message })); }
    setZipping(null);
  });
  // Client: name their selection, then get a link that shows only their picks, for a partner, friend or planner to pick from
  const shareUrl = (t) => `${location.origin}/g/${t}`;
  const shareSelection = () => needName(() => {
    if (shareInfo?.token) setShareLink({ step: "link", title: shareInfo.title || "", url: shareUrl(shareInfo.token), copied: false });
    else setShareLink({ step: "name", title: tx("Our favourites"), url: "", copied: false });
  });
  const saveShare = async (title) => {
    setShareLink((x) => ({ ...x, busy: true }));
    const args = { p_token: token, p_password: pass || null, p_viewer: vid, p_name: who || name || "" };
    let { data, error } = await supabase.rpc("gallery_share_selection", { ...args, p_title: title.trim() });
    if (error && /function|schema cache/i.test(error.message || "")) ({ data, error } = await supabase.rpc("gallery_share_selection", args)); // before update 22
    if (error || !data) { setShareLink((x) => ({ ...x, busy: false })); return window.alert?.(error?.message || tx("Couldn't make the link. Try again.")); }
    setShareLink({ step: "link", title: title.trim(), url: shareUrl(data), copied: false, busy: false, renaming: false });
    loadShare();
  };
  // Guest: send their hearts back to the person who shared
  const sendPicksBack = () => needName(() => setSendBack({ msg: "", busy: false, sent: false }));
  const submitBack = async () => {
    setSendBack((x) => ({ ...x, busy: true }));
    const { data, error } = await supabase.rpc("gallery_share_reply", { p_token: token, p_viewer: guest, p_name: name, p_message: sendBack.msg });
    if (error) { setSendBack((x) => ({ ...x, busy: false })); return window.alert?.(error.message); }
    writeLS("jv-sent-" + token, "1");
    supabase.functions.invoke("send-email", { body: { kind: "picks_returned", token, guest } }).catch(() => {}); // emails the client
    setSendBack((x) => ({ ...x, busy: false, sent: true, n: data?.picks }));
  };
  const sentBefore = shared && readLS("jv-sent-" + token) === "1";
  // Client: narrow their selection down to what someone sent back
  const keepOnly = async (r) => {
    const drop = [...mine].filter((id) => !r.picks.includes(id));
    if (!drop.length) return;
    if (!window.confirm(txn(drop.length, "Remove {n} photo from your favourites, keeping only the {k} {name} picked?", "Remove {n} photos from your favourites, keeping only the {k} {name} picked?", { k: r.picks.length, name: r.name }))) return;
    for (const id of drop) await supabase.rpc("gallery_toggle_favorite", { p_token: token, p_password: pass || null, p_photo: id, p_viewer: vid, p_name: who || name || "" });
    await loadFeedback(); await loadShare(); setReplyView(null);
  };
  const viewReply = (r) => {
    setReplyView(r.id); setOnlyFavs(false); setSetId("all");
    if (!r.seen) supabase.rpc("gallery_share_seen", { p_token: token, p_password: pass || null, p_viewer: vid }).then(loadShare).catch(() => {});
  };
  const addNote = (p) => needName(async (nm) => {
    const body = note.trim(); if (!body) return;
    const { data, error } = await supabase.rpc("gallery_add_comment", { p_token: token, p_password: pass || null, p_photo: p.id, p_viewer: vid, p_name: nm, p_body: body });
    if (error) return;
    setNotes((n) => [...n, data]); setNote("");
  });

  useEffect(() => {
    if (open < 0) return;
    const h = (e) => {
      if (e.target.closest?.("input,textarea")) return;
      if (e.key === "Escape") setOpen(-1);
      if (e.key === "ArrowRight") setOpen((i) => Math.min(photos.length - 1, i + 1));
      if (e.key === "ArrowLeft") setOpen((i) => Math.max(0, i - 1));
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [open, photos.length]);

  if (state.loading && !g) return <div className="loading">{tx("Opening the gallery…")}</div>;
  if (state.error === "password") return (
    <div className="cg-lock" style={state.cover ? { "--cg-bg": `url("${publicUrl(state.cover)}")` } : undefined}>
      <form className="cg-lock-card" onSubmit={(e) => { e.preventDefault(); load(pw); }}>
        {state.studio && <div className="cg-lock-brand"><StudioLogo studio={state.studio} className="studio-mark" /><span>{state.studio.name}</span></div>}
        <span className="cg-lock-ic"><Icon name="lock" /></span>
        <h1>{state.title}</h1>
        {state.date && <p className="cg-lock-date">{fdate(state.date)}</p>}
        <p className="sub">{tx("This gallery is private. Enter the password your photographer sent you.")}</p>
        <div className="cg-lock-field">
          <input id="cg-pw" type={showPw ? "text" : "password"} autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder={tx("Password")} aria-label={tx("Password")} />
          <button type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? tx("Hide password") : tx("Show password")}><Icon name="eye" /></button>
        </div>
        {state.tried && <p className="err">{tx("That password didn't work. Check it and try again.")}</p>}
        <button className="btn btn-primary">{tx("View gallery")}</button>
      </form>
    </div>
  );
  // The studio opens the gallery once the contract is signed and / or the bill is paid
  if (state.error === "locked") {
    const needs = state.needs || [];
    const studioName = state.studio?.name || tx("your photographer");
    const what = needs.includes("contract") && needs.includes("paid") ? tx("sign your contract and pay your balance") : needs.includes("contract") ? tx("sign your contract") : tx("pay your balance");
    return (
      <div className="cg-lock" style={state.cover ? { "--cg-bg": `url("${publicUrl(state.cover)}")` } : undefined}>
        <div className="cg-lock-card">
          {state.studio && <div className="cg-lock-brand"><StudioLogo studio={state.studio} className="studio-mark" /><span>{state.studio.name}</span></div>}
          <span className="cg-lock-ic"><Icon name="lock" /></span>
          <h1>{state.title || tx("Your photos")}</h1>
          <p className="sub">{tx("Your photos are ready. To open them, please {what}.", { what })}</p>
          <p className="sub" style={{ fontSize: 13, marginTop: -8 }}>{tx("Use the link in your email from {studio}. Then come back to this page.", { studio: studioName })}</p>
          <button type="button" className="btn btn-primary" onClick={() => { let saved = ""; try { saved = localStorage.getItem("jv-gpw-" + token) || ""; } catch { /* private */ } load(saved || pw); }}>{tx("I've done it, open my photos")}</button>
        </div>
      </div>
    );
  }
  if (state.error) return (
    <div className="cg-gate"><div className="card"><Icon name="image" />
      <h1 className="h-m">{state.error === "expired" ? tx("This gallery has expired") : state.error === "not_published" ? tx("This gallery isn't ready yet") : tx("We couldn't find this gallery")}</h1>
      <p className="sub">{state.error === "expired" ? tx("Ask your photographer to extend it.") : state.error === "not_published" ? tx("Your photographer is still working on it. Check back soon.") : tx("Check the link, or ask your photographer for a new one.")}</p>
    </div></div>
  );

  const dl = dl0;
  const cur = photos[open];
  // No right-click or press-and-hold "Save image", and no dragging photos out: saving goes through the Download button, when it's on.
  // Typing boxes keep their menu, so people can still paste.
  const guard = {
    onContextMenu: (e) => { if (!e.target.closest?.("input, textarea")) e.preventDefault(); },
    onDragStart: (e) => e.preventDefault(),
  };
  return (
    <div className="cg" {...guard}>
      <header className="cg-bar">
        <StudioLogo studio={g.studio} className="studio-mark" /><b>{g.studio?.name}</b>
        <span className="spacer" />
        {g.viewer?.name && <span className="sub">{tx("Hi {name}", { name: g.viewer.name })}</span>}
        <LangSwitch />
      </header>
      {d.sets.length > 1 && (
        <nav className="cg-sets" aria-label={tx("Photo sets")}>
          <button type="button" aria-pressed={setId === "all"} onClick={() => setSetId("all")}>{tx("All")}</button>
          {d.sets.map((s) => <button key={s.id} type="button" aria-pressed={setId === s.id} onClick={() => setSetId(s.id)}>{s.name}</button>)}
        </nav>
      )}
      {shared && (
        <div className="cg-shared">
          <Icon name="heart" />
          <div>{g.share.title && <b className="cg-share-title">{g.share.title}</b>}
            <b>{txn((g.photos || []).length, "{name} shared {n} photo they picked", "{name} shared {n} photos they picked", { name: g.share.by })}</b>
            <span>{tx("Heart the ones you love, then send your picks back to {name}.", { name: g.share.by })}</span></div>
          {guest && <small className="sub">{tx("Picking as {email}", { email: guest })} · <button type="button" className="linkish" onClick={() => { writeLS("jv-guest-email", ""); setGuest(""); setMine(new Set()); }}>{tx("Not you?")}</button></small>}
        </div>
      )}
      {!shared && shareInfo?.replies?.length > 0 && (
        <div className="cg-replies">
          {shareInfo.replies.map((r) => (
            <div key={r.id} className={`cg-reply ${r.seen ? "" : "is-new"}`}>
              <Icon name="heart" />
              <div>
                <b>{txn(r.picks.length, "{name} sent back {n} pick", "{name} sent back {n} picks", { name: r.name })}{!r.seen && <span className="pill p-joy">{tx("New")}</span>}</b>
                {r.message && <span className="cg-reply-msg">“{r.message}”</span>}
                <small className="sub">{txn(mine.size, "From your {n} favourite", "From your {n} favourites", {})}{shareInfo.title ? ` · ${shareInfo.title}` : ""}</small>
              </div>
              <div className="cg-reply-acts">
                {replyView === r.id
                  ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReplyView(null)}>{tx("Show all photos")}</button>
                  : <button type="button" className="btn btn-primary btn-sm" disabled={!r.picks.length} onClick={() => viewReply(r)}>{tx("See {name}'s picks", { name: r.name })}</button>}
                {r.picks.length > 0 && r.picks.length < mine.size && <button type="button" className="btn btn-ghost btn-sm" onClick={() => keepOnly(r)}>{tx("Keep only these")}</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {(favOn || dl0.on || canShow) && (
        <div className="cg-tools">
          {canShow && <button type="button" onClick={() => setShow(true)}><span className="cg-play" aria-hidden="true" />{tx("Slideshow")}</button>}
          {dl0.on && <button type="button" disabled={!!zipping} onClick={() => saveZip(g.photos || [], tx("All photos"))}><Icon name="download" />{zipping ? tx("Preparing {a} of {b}…", { a: zipping.done, b: zipping.total }) : tx("Download all ({n})", { n: (g.photos || []).length })}</button>}
          {dl0.on && setId !== "all" && !zipping && <button type="button" onClick={() => saveZip(photos, d.sets.find((x) => x.id === setId)?.name || "")}><Icon name="download" />{tx("Download this set")}</button>}
          {dl0.on && onlyFavs && mine.size > 0 && !zipping && <button type="button" onClick={() => saveZip((g.photos || []).filter((p) => mine.has(p.id)), tx("My favourites"))}><Icon name="download" />{tx("Download my favourites")}</button>}
          {favOn && <button type="button" aria-pressed={onlyFavs} onClick={() => setOnlyFavs(!onlyFavs)}><Icon name="heart" />{onlyFavs ? tx("Show all photos") : tx("My favourites ({n})", { n: mine.size })}</button>}
          {favOn && !shared && mine.size > 0 && <button type="button" className="cg-share-btn" onClick={shareSelection}><Icon name="link" />{shareInfo?.token ? tx("Shared: {title}", { title: shareInfo.title || tx("My selection") }) : tx("Share my selection")}</button>}
          {favOn && !shared && <span className="sub" style={{ fontSize: 13 }}>{tx("Tap the heart to pick your favourites. Open a photo to leave a note for your photographer.")}</span>}
        </div>
      )}
      <GalleryPreview d={d} photos={photos} studioName={g.studio?.name} device={window.innerWidth < 700 ? "phone" : "desktop"} full onPhoto={setOpen}
        favs={mine} onFav={favOn ? toggleFav : undefined} notes={noteCount} />
      {onlyFavs && !photos.length && <p className="gp-empty">{tx("No favourites yet. Tap the heart on the photos you love.")}</p>}
      {shared && favOn && mine.size > 0 && (
        <div className="cg-sendbar" role="region" aria-label={tx("Send your picks")}>
          <span><b>{txn(mine.size, "{n} pick", "{n} picks")}</b>{sentBefore ? ` · ${tx("sent to {name}", { name: g.share.by })}` : ""}</span>
          <button type="button" className="btn btn-primary" onClick={sendPicksBack}><Icon name="send" />{sentBefore ? tx("Send again") : tx("Send my picks to {name}", { name: g.share.by })}</button>
        </div>
      )}
      {show && <Slideshow photos={slides} title={d.title} onClose={() => setShow(false)} wm={wmProps(d.design?.watermark, g.studio?.name)} />}
      {g.studio && g.studio.branded === false && <p className="cg-made"><a href="https://getjovita.com" target="_blank" rel="noreferrer">{tx("Made with")} <Mark dot="currentColor" style={{ width: 9, height: 13 }} /> jovita</a></p>}
      {cur && (
        <div className="cg-light cg-view" role="dialog" aria-modal="true" aria-label={tx("Photo {n} of {total}", { n: open + 1, total: photos.length })} onClick={(e) => e.target === e.currentTarget && setOpen(-1)}>
          {isVideo(cur.path) ? <video key={cur.path} src={publicUrl(cur.path)} controls autoPlay playsInline poster={thumbUrl(cur.path)} />
            : (() => { const im = isRaw(cur.path) ? <img src={thumbUrl(cur.path)} alt={cur.name || ""} /> : <img src={publicUrl(cur.path)} alt={cur.name || ""} />; const w = wmProps(d.design?.watermark, g.studio?.name); return w ? <span {...w}>{im}</span> : im; })()}
          {panel && !shared && (
            <aside className="lb-notes" onClick={(e) => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><b className="lb-file">{cur.name || tx("Photo {n}", { n: open + 1 })}</b><button type="button" className="x" onClick={() => setPanel(false)} aria-label={tx("Close notes")}><Icon name="x" /></button></div>
              <div className="lb-thread">
                {notes.filter((c) => c.photo_id === cur.id).map((c) => <div key={c.id} className={`lb-note ${c.from_client ? "me" : ""}`}><small>{c.from_client ? (c.author || tx("You")) : g.studio?.name}</small>{c.body}</div>)}
                {!notes.some((c) => c.photo_id === cur.id) && <p className="sub" style={{ fontSize: 13 }}>{tx("Tell your photographer what you'd like changed on this photo, e.g. \"please brighten it a little\".")}</p>}
              </div>
              <form className="lb-reply" onSubmit={(e) => { e.preventDefault(); addNote(cur); }}>
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={tx("Write a note…")} aria-label={tx("Write a note")} maxLength={2000} />
                <button className="btn btn-primary btn-sm" disabled={!note.trim()}><Icon name="send" /></button>
              </form>
            </aside>
          )}
          <button type="button" className="cg-x" onClick={() => setOpen(-1)} aria-label={tx("Close")}><Icon name="x" /></button>
          {open > 0 && <button type="button" className="cg-prev" onClick={() => setOpen(open - 1)} aria-label={tx("Previous photo")}>‹</button>}
          {open < photos.length - 1 && <button type="button" className="cg-next" onClick={() => setOpen(open + 1)} aria-label={tx("Next photo")}>›</button>}
          <div className="cg-lb-tools" onClick={(e) => e.stopPropagation()}>
            <span className="cg-lb-name">{cur.name ? <b>{cur.name}</b> : null}<small>{open + 1} / {photos.length}</small></span>
            {favOn && <button type="button" className="btn btn-secondary btn-sm" aria-pressed={mine.has(cur.id)} onClick={() => toggleFav(cur)}><Icon name="heart" />{mine.has(cur.id) ? tx("Favourite") : tx("Add to favourites")}</button>}
            {!shared && <button type="button" className="btn btn-secondary btn-sm" aria-pressed={panel} onClick={() => setPanel(!panel)}><Icon name="chat" />{noteCount[cur.id] ? tx("Notes ({n})", { n: noteCount[cur.id] }) : tx("Leave a note")}</button>}
            {dl.on && <button type="button" className="btn btn-secondary btn-sm" onClick={() => saveOne(cur)}><Icon name="download" />{tx("Download")}</button>}
          </div>
        </div>
      )}
      {howSave && (
        <div className="scrim modal-wrap" style={{ zIndex: 90 }} onMouseDown={(e) => e.target === e.currentTarget && howSave.pick("cancel")}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="how-save-t">
            <h2 id="how-save-t" className="h-m">{txn(howSave.n, "Save {n} photo", "Save {n} photos")}</h2>
            <p className="sub" style={{ fontSize: 14 }}>{tx("Put them in your Photos app, or download them as one zip file to your Files.")}</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <button type="button" className="btn btn-primary" autoFocus onClick={() => howSave.pick("photos")}><Icon name="download" />{tx("Save to Photos")}</button>
              <button type="button" className="btn btn-secondary" onClick={() => howSave.pick("zip")}>{tx("Download as a zip file")}</button>
              <button type="button" className="btn btn-ghost" onClick={() => howSave.pick("cancel")}>{tx("Cancel")}</button>
            </div>
          </div>
        </div>
      )}
      {shareLink && (
        <div className="scrim modal-wrap" style={{ zIndex: 90 }} onMouseDown={(e) => e.target === e.currentTarget && setShareLink(null)}>
          {shareLink.step === "name" || shareLink.renaming ? (
            <form className="modal" role="dialog" aria-modal="true" aria-label={tx("Name your selection")} onSubmit={(e) => { e.preventDefault(); if (shareLink.title.trim()) saveShare(shareLink.title); }}>
              <h2 className="h-m">{shareLink.renaming ? tx("Rename your selection") : tx("Name your selection")}</h2>
              <p className="sub" style={{ fontSize: 14 }}>{tx("Give it a name so everyone knows what they're picking for.")}</p>
              <div className="field"><label htmlFor="cg-sel-name">{tx("Selection name")}</label>
                <input id="cg-sel-name" autoFocus maxLength={80} value={shareLink.title} onChange={(e) => setShareLink({ ...shareLink, title: e.target.value })} placeholder={tx("e.g. Album picks, Prints for Mum")} /></div>
              <div className="cg-name-ideas">{[tx("Album picks"), tx("Prints for the wall"), tx("Ones for Mum")].map((t) => <button key={t} type="button" onClick={() => setShareLink({ ...shareLink, title: t })}>{t}</button>)}</div>
              <p className="sub" style={{ fontSize: 13 }}>{txn(mine.size, "{n} photo in this selection.", "{n} photos in this selection.")}</p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <button type="button" className="btn btn-ghost" onClick={() => (shareLink.renaming ? setShareLink({ ...shareLink, renaming: false, title: shareInfo?.title || shareLink.title }) : setShareLink(null))}>{tx("Cancel")}</button>
                <button className="btn btn-primary" disabled={shareLink.busy || !shareLink.title.trim()}>{shareLink.busy ? tx("One moment…") : shareLink.renaming ? tx("Save name") : tx("Create link")}</button>
              </div>
            </form>
          ) : (
            <div className="modal" role="dialog" aria-modal="true" aria-label={tx("Share my selection")}>
              <div className="cg-share-head">
                <div><p className="eyebrow">{tx("Your selection")}</p><h2 className="h-m">{shareLink.title || tx("My selection")}</h2></div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShareLink({ ...shareLink, renaming: true })}><Icon name="edit" />{tx("Rename")}</button>
              </div>
              <p className="sub" style={{ fontSize: 14 }}>{txn(mine.size, "Anyone with this link sees only the {n} photo you picked, hearts their favourites and sends them back to you. They can't download.", "Anyone with this link sees only the {n} photos you picked, hearts their favourites and sends them back to you. They can't download.")}</p>
              <div className="cg-share-link"><input readOnly value={shareLink.url} aria-label={tx("Link")} onFocus={(e) => e.target.select()} />
                <button type="button" className="btn btn-primary btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(shareLink.url); setShareLink({ ...shareLink, copied: true }); } catch { /* select it instead */ } }}><Icon name="link" />{shareLink.copied ? tx("Copied") : tx("Copy")}</button></div>
              <p className="sub" style={{ fontSize: 13 }}>{tx("When they send their picks back, you'll see them here in your gallery.")}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "flex-end" }}>
                {navigator.share && <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigator.share({ title: shareLink.title || d.title, text: tx("Help me pick! {title}", { title: shareLink.title || d.title }), url: shareLink.url }).catch(() => {})}>{tx("Share…")}</button>}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShareLink(null)}>{tx("Done")}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {sendBack && (
        <div className="scrim modal-wrap" style={{ zIndex: 90 }} onMouseDown={(e) => e.target === e.currentTarget && setSendBack(null)}>
          {sendBack.sent ? (
            <div className="modal cg-sent" role="dialog" aria-modal="true" aria-label={tx("Sent")}>
              <span className="cg-sent-ic"><Icon name="check" /></span>
              <h2 className="h-m">{tx("Sent to {name}!", { name: g.share.by })}</h2>
              <p className="sub" style={{ fontSize: 14 }}>{txn(sendBack.n || mine.size, "{name} can now see your {n} pick in their gallery. Change your hearts any time and send again.", "{name} can now see your {n} picks in their gallery. Change your hearts any time and send again.", { name: g.share.by })}</p>
              <div style={{ display: "flex", justifyContent: "flex-end" }}><button type="button" className="btn btn-primary" onClick={() => setSendBack(null)}>{tx("Done")}</button></div>
            </div>
          ) : (
            <form className="modal" role="dialog" aria-modal="true" aria-label={tx("Send your picks")} onSubmit={(e) => { e.preventDefault(); submitBack(); }}>
              <h2 className="h-m">{tx("Send your picks to {name}", { name: g.share.by })}</h2>
              <p className="sub" style={{ fontSize: 14 }}>{txn(mine.size, "{n} photo you hearted.", "{n} photos you hearted.")}</p>
              <div className="field"><label htmlFor="cg-back-msg">{tx("Add a note (optional)")}</label>
                <textarea id="cg-back-msg" rows={3} maxLength={500} value={sendBack.msg} onChange={(e) => setSendBack({ ...sendBack, msg: e.target.value })} placeholder={tx("e.g. Love the ones by the lake!")} /></div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setSendBack(null)}>{tx("Cancel")}</button>
                <button className="btn btn-primary" disabled={sendBack.busy}><Icon name="send" />{sendBack.busy ? tx("Sending…") : tx("Send")}</button>
              </div>
            </form>
          )}
        </div>
      )}
      {pinAsk && <PinAsk studio={g.studio?.name} onClose={() => setPinAsk(null)} onTry={pinAsk} />}
      {ask && (
        <div className="scrim modal-wrap" style={{ zIndex: 90 }} onMouseDown={(e) => { if (e.target === e.currentTarget) { setAsk(null); setAskEmail(false); } }}>
          <form className="modal" role="dialog" aria-modal="true" aria-label={tx("Your name")} onSubmit={(e) => {
            e.preventDefault(); const n = name.trim(); if (!n) return;
            const em = email.trim().toLowerCase();
            const wantEmail = shared || askEmail;
            if (wantEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return;
            writeLS("jv-viewer-name", n);
            if (shared) { writeLS("jv-guest-email", em); setGuest(em); }
            else if (askEmail) { writeLS("jv-visitor-email", em); setVemail(em); }
            const fn = ask; setAsk(null); setAskEmail(false); fn(n, wantEmail ? em : undefined);
          }}>
            <h2 className="h-m">{shared ? tx("Who's picking?") : askEmail ? tx("Before you download") : tx("What's your name?")}</h2>
            <p className="sub" style={{ fontSize: 14 }}>{tx(shared ? "So {studio} knows whose picks these are." : askEmail ? "So {studio} knows who downloaded the photos." : "So {studio} knows whose picks and notes these are.", { studio: g.studio?.name || tx("your photographer") })}</p>
            <div className="field"><label htmlFor="cg-name">{tx("Your name")}</label><input id="cg-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></div>
            {(shared || askEmail) && <div className="field"><label htmlFor="cg-email">{tx("Your email")}</label><input id="cg-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} placeholder="you@example.com" /></div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><button type="button" className="btn btn-ghost" onClick={() => { setAsk(null); setAskEmail(false); }}>{tx("Cancel")}</button><button className="btn btn-primary">{tx("Continue")}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function PinAsk({ studio, onClose, onTry }) {
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="scrim modal-wrap" style={{ zIndex: 90 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" role="dialog" aria-modal="true" aria-label={tx("Download PIN")} onSubmit={async (e) => { e.preventDefault(); const m = await onTry(v.trim()); if (m) setErr(m); }}>
        <h2 className="h-m">{tx("Enter the download PIN")}</h2>
        <p className="sub" style={{ fontSize: 14 }}>{tx("{studio} sent you a 4-digit PIN for downloads.", { studio: studio || tx("Your photographer") })}</p>
        <div className="field"><label htmlFor="cg-pin">{tx("PIN")}</label><input id="cg-pin" inputMode="numeric" autoFocus maxLength={8} value={v} onChange={(e) => setV(e.target.value)} /></div>
        {err && <p className="err">{err}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><button type="button" className="btn btn-ghost" onClick={onClose}>{tx("Cancel")}</button><button className="btn btn-primary">{tx("Download")}</button></div>
      </form>
    </div>
  );
}
