import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { SaveState, useAutosave } from "../lib/autosave";
import { freeSlug, slugify } from "../lib/gallerySlug";
import { addDays, clientMatches, fdate } from "../lib/format";
import { tx, txn } from "../lib/i18n";
import { Toggle, useToast } from "./ui";
import Icon from "./Icon";
import GalleryShare, { galleryLink } from "./GalleryShare";
import { sendEmail } from "../lib/email";
import { useUi } from "./Shell";
import { mediaDownloadUrl, mediaPut, mediaRemove, mediaUrl } from "../lib/media";
import { publicGalleryLink, studioBase } from "../lib/links";
import { WM_DEFAULT, WM_POS, wmProps } from "../lib/watermark";

const uid = () => Math.random().toString(36).slice(2, 9);
export const publicUrl = (path) => mediaUrl(path);
// Every upload also gets a light 1200px copy (name.thumb.jpg) so grids load fast; originals are kept for downloads
export const RAW_EXT = ["cr2", "cr3", "nef", "arw", "dng", "raf", "rw2", "orf", "srw", "pef"];
export const isRaw = (path) => RAW_EXT.includes(String(path || "").split(".").pop().toLowerCase());
export const VIDEO_EXT = ["mp4", "mov", "m4v", "webm"];
export const isVideo = (path) => VIDEO_EXT.includes(String(path || "").split(".").pop().toLowerCase());
// Download with the original file name (IMG_0123.jpg), not the storage name
export const downloadUrl = (path, name) => mediaDownloadUrl(path, name);
export const thumbPath = (path) => String(path || "").replace(/\.[^./]+$/, ".thumb.jpg");
// Delete a whole gallery: its photos, sets, favourites, notes and invites go with it (database cascade); files are cleared in the background
export async function deleteGalleryAll(gid, remove) {
  const paths = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from("gallery_photos").select("path").eq("gallery_id", gid).range(from, from + 999);
    if (!data?.length) break;
    data.forEach((r) => paths.push(r.path, thumbPath(r.path)));
    if (data.length < 1000) break;
  }
  await remove("galleries", gid);
  mediaRemove(paths);
  return paths.length / 2;
}
export const thumbUrl = (path) => (path ? publicUrl(thumbPath(path)) : "");
// <Thumb> shows the light copy, and falls back to the original for photos uploaded before thumbnails existed
export function Thumb({ path, alt = "", thumb, ...rest }) {
  // thumb === false: no preview copy yet, so go straight to the original instead of waiting for a miss
  const first = thumb === false && !isRaw(path) && !isVideo(path) ? publicUrl(path) : thumbUrl(path);
  const [src, setSrc] = useState(first);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setSrc(first); setBroken(false); }, [path, first]);
  if (isRaw(path) && src === publicUrl(path)) return <span className="raw-tile" aria-label={alt}>RAW<small>.{String(path).split(".").pop().toUpperCase()}</small></span>;
  if (isVideo(path)) {
    // Videos show their first frame (saved at upload) with a play mark
    const { style, onClick, className = "" } = rest;
    return (
      <span className={`thumb-vid ${className}`} style={style} onClick={onClick} role={onClick ? "button" : undefined} aria-label={alt}>
        {!broken ? <img src={thumbUrl(path)} alt={alt} loading="lazy" decoding="async" onLoad={(e) => e.currentTarget.classList.add("in")} onError={() => setBroken(true)} /> : <span className="vid-blank" />}
        <i className="vid-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></i>
      </span>
    );
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" onLoad={(e) => e.currentTarget.classList.add("in")} onError={() => { if (src !== publicUrl(path)) setSrc(publicUrl(path)); }} {...rest} />;
}
// First frame of a video, as a small JPG for grids
async function makeVideoThumb(file, max = 1200) {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = bad; setTimeout(bad, 15000); });
    v.currentTime = Math.min(1, (v.duration || 2) / 4);
    await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 4000); });
    const scale = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
    if (!w || !h) return {};
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(v, 0, 0, w, h);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
    return { blob, width: v.videoWidth, height: v.videoHeight };
  } catch { return {}; } finally { URL.revokeObjectURL(url); }
}
export async function makeThumb(file, max = 1200) {
  try {
    const probe = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(probe.width, probe.height));
    const w = Math.round(probe.width * scale), h = Math.round(probe.height * scale);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(probe, 0, 0, w, h);
    const dims = { width: probe.width, height: probe.height };
    probe.close?.();
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
    return { blob, ...dims };
  } catch { return { blob: null, width: null, height: null }; } // HEIC/RAW may not decode in the browser
}
const fmtBytes = (n) => (n >= 1e12 ? +(n / 1e12).toFixed(1) + " TB" : n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1024 ** 2)) + " MB");

export const COVERS = [
  ["center", "Centre"], ["left", "Left"], ["novel", "Novel"], ["vintage", "Vintage"], ["frame", "Frame"],
  ["stripe", "Stripe"], ["divider", "Divider"], ["journal", "Journal"], ["classic", "Classic"], ["none", "None"],
];
export const FONTS = {
  sans: ["Sans", "A neutral font", "'Figtree', system-ui, sans-serif", 600, "none", 0],
  serif: ["Serif", "A classic font", "Georgia, 'Times New Roman', serif", 400, "none", 0],
  modern: ["Modern", "A sophisticated font", "'Bricolage Grotesque', system-ui, sans-serif", 600, "none", 0],
  timeless: ["Timeless", "A light and airy font", "Didot, 'Bodoni 72', Georgia, serif", 300, "none", 0.02],
  bold: ["Bold", "A punchy font", "'Bricolage Grotesque', system-ui, sans-serif", 800, "uppercase", 0.02],
  subtle: ["Subtle", "A minimal font", "'Figtree', system-ui, sans-serif", 300, "uppercase", 0.2],
};
export const PALETTES = {
  light: ["Light", "#FFFFFF", "#F2F2F2", "#2B2B2B"], jovita: ["Jovita", "#FBF8FF", "#E9DDFB", "#261433"],
  gold: ["Gold", "#FFFDF7", "#F5EFE2", "#A08A5C"], rose: ["Rose", "#FCF8F8", "#F1E8E8", "#A07C7C"],
  terracotta: ["Terracotta", "#FCF8F4", "#F1E6DC", "#A8714E"], sand: ["Sand", "#F8F6F3", "#ECE6DF", "#9C8778"],
  olive: ["Olive", "#F9FAF5", "#ECEEE3", "#8E9670"], agave: ["Agave", "#F6F8F7", "#E6ECE9", "#7D9A90"],
  sea: ["Sea", "#F7F8FA", "#E7EAF0", "#868CA6"], night: ["Night", "#17101F", "#21182B", "#FFB320"],
};
const DEF_DESIGN = { cover: "center", font: "sans", palette: "light", grid: { style: "vertical", size: "regular", spacing: "regular" } };
const DEF_SETTINGS = {
  tags: [], watermark: "none", password: "", show_home: false, exclusive: false,
  download: { on: true, high: true, high_size: "original", web: true, web_size: "1024", video: false, pin_on: true, pin: String(1000 + Math.floor(Math.random() * 9000)) },
  favorite: { on: true, notes: true },
};

function toDraft(g) {
  const settings = { ...DEF_SETTINGS, ...(g.settings || {}) };
  if (settings.watermark === "studio" && !g.design?.watermark) g = { ...g, design: { ...(g.design || {}), watermark: { kind: "text", text: "", pos: "br", size: 22, opacity: 55 } } };
  settings.download = { ...DEF_SETTINGS.download, ...(g.settings?.download || {}) };
  settings.favorite = { ...DEF_SETTINGS.favorite, ...(g.settings?.favorite || {}) };
  const design = { ...DEF_DESIGN, ...(g.design || {}) };
  design.grid = { ...DEF_DESIGN.grid, ...(g.design?.grid || {}) };
  return {
    title: g.title || "", event_date: g.event_date || "", expires_on: g.expires_on || "", slug: g.slug || slugify(g.title),
    sets: Array.isArray(g.sets) && g.sets.length ? g.sets : [{ id: "highlights", name: "Highlights", description: "" }],
    cover_path: g.cover_path || "", design, settings,
  };
}

// Masonry that reads left to right like a book (IMG_1, IMG_2, IMG_3 across the top row), not down each column:
// each photo goes into the shortest column so far, by its shape
function masonry(list, cols) {
  const out = Array.from({ length: Math.max(1, cols) }, () => []), h = new Array(out.length).fill(0);
  list.forEach((p, i) => {
    let c = 0; for (let k = 1; k < out.length; k++) if (h[k] < h[c] - 0.01) c = k;
    out[c].push({ p, i }); h[c] += p.width && p.height ? p.height / p.width : 1.25;
  });
  return out;
}
/* ---------- Live preview of the client gallery ---------- */
export function GalleryPreview({ d, photos, studioName, device, full = false, onPhoto, favs, onFav, notes }) {
  const pal = PALETTES[d.design.palette] || PALETTES.light;
  const f = FONTS[d.design.font] || FONTS.sans;
  const coverUrl = publicUrl(d.cover_path) || (photos[0] && publicUrl(photos[0].path));
  const g = d.design.grid;
  const titleStyle = { fontFamily: f[2], fontWeight: f[3], textTransform: f[4], letterSpacing: `${f[5]}em` };
  const cover = d.design.cover;
  const bg = coverUrl ? { backgroundImage: `url("${coverUrl}")` } : { background: pal[2] };
  const date = d.event_date ? fdate(d.event_date) : "";
  const title = d.title || tx("Gallery name");
  const btn = <span className="gp-btn" style={{ background: pal[3], color: pal[1] }}>{tx("View gallery")}</span>;
  const coverEl = {
    center: <div className="gp-cover gp-center" style={bg}><div className="gp-shade" /><div className="gp-ttl" style={{ color: "#FFF" }}><h3 style={titleStyle}>{title}</h3><small>{date}</small>{btn}</div></div>,
    left: <div className="gp-cover gp-left" style={bg}><div className="gp-shade" /><div className="gp-ttl" style={{ color: "#FFF" }}><h3 style={titleStyle}>{title}</h3><small>{date}</small>{btn}</div></div>,
    novel: <div className="gp-cover gp-split" style={{ background: pal[1] }}><div className="gp-ttl" style={{ color: pal[3] }}><h3 style={titleStyle}>{title}</h3><small>{date}</small>{btn}</div><div className="gp-img" style={bg} /></div>,
    vintage: <div className="gp-cover gp-vintage" style={{ background: pal[1] }}><div className="gp-img" style={bg} /><div className="gp-ttl" style={{ color: pal[3] }}><h3 style={titleStyle}>{title}</h3><small>{date}</small></div></div>,
    frame: <div className="gp-cover gp-frame" style={{ background: pal[1] }}><div className="gp-img" style={bg}><div className="gp-ttl" style={{ color: "#FFF" }}><h3 style={titleStyle}>{title}</h3><small>{date}</small></div></div></div>,
    stripe: <div className="gp-cover gp-center" style={bg}><div className="gp-shade" /><div className="gp-ttl gp-stripe" style={{ color: "#FFF" }}><h3 style={titleStyle}>{title}</h3><small>{date}</small></div></div>,
    divider: <div className="gp-cover gp-split" style={{ background: pal[1] }}><div className="gp-img" style={bg} /><div className="gp-ttl" style={{ color: pal[3] }}><h3 style={titleStyle}>{title}</h3><small>{date}</small>{btn}</div></div>,
    journal: <div className="gp-cover gp-journal" style={{ background: pal[1] }}><div className="gp-img" style={bg} /><div className="gp-ttl" style={{ color: pal[3], textAlign: "right" }}><h3 style={titleStyle}>{title}</h3><small>{date}</small></div></div>,
    classic: <div className="gp-cover gp-classic" style={{ background: pal[1] }}><div className="gp-img" style={bg} /><div className="gp-ttl" style={{ color: pal[3] }}><h3 style={titleStyle}>{title}</h3><small>{date}</small></div></div>,
    none: <div className="gp-cover gp-none" style={{ background: pal[1] }}><div className="gp-ttl" style={{ color: pal[3] }}><h3 style={titleStyle}>{title}</h3><small>{date}</small></div></div>,
  }[cover] || null;
  // The client's page fits more photos per row on wide screens (4 to 5), the small previews keep 2 to 3
  const wide = full && device !== "phone" ? (window.innerWidth >= 1500 ? 5 : window.innerWidth >= 1100 ? 4 : 3) : 3;
  const cols = device === "phone" ? (g.size === "large" ? 1 : 2) : g.size === "large" ? Math.max(2, wide - 2) : wide;
  // On the client's page each photo gets a heart, and shows how many notes it has
  const item = (p, i, el) => !onFav ? <span key={p.id || p.path} style={{ display: "contents" }}>{el}</span> : (
    <span key={p.id || p.path} className="gp-item">
      {el}
      <button type="button" className="gp-heart" aria-pressed={!!favs?.has(p.id)} onClick={() => onFav(p)} aria-label={favs?.has(p.id) ? tx("Remove from favourites") : tx("Add to favourites")}><Icon name="heart" /></button>
      {notes?.[p.id] ? <span className="gp-notecount"><Icon name="chat" />{notes[p.id]}</span> : null}
    </span>
  );
  const gap = g.spacing === "large" ? 14 : 4;
  // Watermark over each photo (and no "Save image" on right-click)
  const wmp = wmProps(d.design.watermark, studioName);
  const box = (el, style) => (wmp ? <span {...wmp} style={{ ...wmp.style, ...style }}>{el}</span> : el);
  return (
    <div className={`gp gp-${device}`} style={{ background: pal[1], color: pal[3] }}>
      {coverEl}
      <div className="gp-nav" style={{ borderColor: pal[2] }}><b style={titleStyle}>{title}</b><span>{studioName}</span><span className="gp-sets">{d.sets.map((s) => <i key={s.id}>{s.name}</i>)}</span></div>
      {photos.length ? (
        g.style === "horizontal"
          ? <div className="gp-rows" style={{ gap, padding: gap }}>{(full ? photos : photos.slice(0, 18)).map((p, i) => item(p, i, box(<Thumb path={p.path} alt={p.name || ""} thumb={p.has_thumb} onClick={onPhoto ? () => onPhoto(i) : undefined} style={{ height: device === "phone" ? 80 : g.size === "large" ? 180 : 120 }} />, { display: "inline-block" })))}</div>
          : <div className="gp-masonry" style={{ gap, padding: gap }}>{masonry(full ? photos : photos.slice(0, 24), cols).map((col, ci) => (
              <div key={ci} className="gp-col">{col.map(({ p, i }) => item(p, i, wmp ? box(<Thumb path={p.path} alt={p.name || ""} thumb={p.has_thumb} width={p.width || undefined} height={p.height || undefined} onClick={onPhoto ? () => onPhoto(i) : undefined} style={{ display: "block" }} />, { marginBottom: gap })
                : <Thumb path={p.path} alt={p.name || ""} thumb={p.has_thumb} width={p.width || undefined} height={p.height || undefined} onClick={onPhoto ? () => onPhoto(i) : undefined} style={{ marginBottom: gap }} />))}</div>))}</div>
      ) : <p className="gp-empty">{tx("There are no photos here yet.")}</p>}
    </div>
  );
}

/* ---------- Small option tiles ---------- */
function Tile({ on, onClick, label, children }) {
  return (
    <button type="button" className="ge-tile" aria-pressed={on} onClick={onClick}>
      <span className="ge-tile-art">{children}</span><span>{label}</span>
    </button>
  );
}
function CoverArt({ k, url }) {
  const img = url ? { backgroundImage: `url("${url}")` } : {};
  const T = <b>{tx("TITLE")}</b>;
  if (k === "none") return <span className="ca ca-none" />;
  if (["novel", "divider"].includes(k)) return <span className={`ca ca-split ${k}`}>{k === "novel" ? <>{T}<i style={img} /></> : <><i style={img} />{T}</>}</span>;
  if (["vintage", "journal", "classic"].includes(k)) return <span className={`ca ca-stack ${k}`}><i style={img} />{T}</span>;
  return <span className={`ca ca-full ${k}`} style={img}>{T}</span>;
}

/* ---------- The editor ---------- */
export default function GalleryEditor({ id, onClose }) {
  const { galleries, studio, client, clients, insert, update, remove, reload, updateStudio, projects = [], invoices = [] } = useData();
  const toast = useToast();
  const g = galleries.find((x) => x.id === id);
  const [tab, setTab] = useState("photos");
  const [sub, setSub] = useState({ photos: (Array.isArray(g?.sets) && g.sets[0]?.id) || "highlights", design: "cover", settings: "general", share: "invite", activity: "views" });
  const [photos, setPhotos] = useState([]);
  const [favs, setFavs] = useState([]);          // clients' picks
  const [downloads, setDownloads] = useState([]); // who downloaded what
  const [openDl, setOpenDl] = useState(null); // the person whose downloads are open
  const [views, setViews] = useState([]); // who opened the gallery, and when
  const [comments, setComments] = useState([]);  // notes on photos, both ways
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [dupes, setDupes] = useState(null);      // { files, names } when some file names are already in the gallery
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(null);  // the Send / Share window
  const [previews, setPreviews] = useState([]);
  const [deleting, setDeleting] = useState(null); // { done, total }  // files uploading right now, shown straight away
  const [uploading, setUploading] = useState(null);
  const [retryList, setRetryList] = useState([]);
  const [offline, setOffline] = useState(typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  // Leaving mid-upload would stop it: ask first
  useEffect(() => {
    if (!uploading) return;
    const h = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [uploading]);
  const [over, setOver] = useState(false);
  const [setModal, setSetModal] = useState(null); // {id?, name, description}
  const [delSet, setDelSet] = useState(null); // the set being deleted
  const [splitSet, setSplitSet] = useState(null); // the set being turned into its own gallery
  const [splitName, setSplitName] = useState("");
  const [splitBusy, setSplitBusy] = useState(false);
  const [delGal, setDelGal] = useState(false); // "Delete gallery" confirm open
  const [delBusy, setDelBusy] = useState(false);
  const [device, setDevice] = useState("desktop");
  const [preview, setPreview] = useState(false);
  const [picked, setPicked] = useState(() => new Set()); // selected photo ids
  const [viewer, setViewer] = useState(-1);               // photo open in the large viewer
  const [viewList, setViewList] = useState(null);         // photos the viewer moves through (one person's picks), else the current set
  const [openWho, setOpenWho] = useState(null);           // Activity: whose picks are open
  useEffect(() => { if (viewer < 0) setViewList(null); }, [viewer]);
  const [menuFor, setMenuFor] = useState(null);           // photo id whose ••• menu is open
  const fileRef = useRef(null);
  const ui = useUi();
  const plan = ui?.plan?.plan || "free";
  // Two galleries can't share a link name (the database refuses the whole save), so a taken one gets -2, -3…
  const takenSlugs = galleries.filter((x) => x.id !== id && x.slug).map((x) => x.slug);
  const [d, setD, status, flush] = useAutosave(g ? toDraft(g) : null, async (v) => {
    const save = (slug) => update("galleries", id, { title: v.title.trim() || tx("Untitled gallery"), event_date: v.event_date || null, expires_on: v.expires_on || null, slug: slug || null, sets: v.sets, cover_path: v.cover_path || null, design: v.design, settings: v.settings, updated_at: new Date().toISOString() });
    const taken = [...takenSlugs];
    for (let i = 0; ; i++) {
      const slug = freeSlug(v.slug, taken);
      try { return await save(slug); }
      catch (e) { if (i > 8 || e?.code !== "23505" || !/slug/.test(e.message || "")) throw e; taken.push(slug); } // made in another tab a moment ago
    }
  });

  // Load every photo (the database hands them over 1,000 at a time)
  const loadPhotos = useCallback(async () => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("gallery_photos").select("*").eq("gallery_id", id).order("position", { ascending: true }).range(from, from + 999);
      if (error || !data) break;
      all.push(...data);
      if (data.length < 1000) break;
    }
    setPhotos(all);
    return all;
  }, [id]);
  useEffect(() => { loadPhotos().then((all) => { if (all && all.length !== (g?.photo_count ?? all.length)) update("galleries", id, { photo_count: all.length }).catch(() => {}); }); }, [loadPhotos]); // eslint-disable-line react-hooks/exhaustive-deps
  // Older photos have no light preview copy: make them in the background so the client's gallery opens fast
  const [fixing, setFixing] = useState(null);
  const fixingRef = useRef(false);
  useEffect(() => {
    const todo = photos.filter((p) => p.has_thumb === false && !isRaw(p.path) && !isVideo(p.path));
    if (!todo.length || fixingRef.current) return;
    fixingRef.current = true;
    (async () => {
      let done = 0;
      setFixing({ done, total: todo.length });
      for (const p of todo) {
        try {
          const head = await fetch(thumbUrl(p.path), { method: "HEAD" }).catch(() => null);
          if (!head?.ok) {
            const blob = await (await fetch(publicUrl(p.path))).blob();
            const t = await makeThumb(blob);
            if (t.blob) await mediaPut(thumbPath(p.path), t.blob, "image/jpeg");
            await supabase.from("gallery_photos").update({ has_thumb: !!t.blob, ...(t.width && !p.width ? { width: t.width, height: t.height } : {}) }).eq("id", p.id);
          } else await supabase.from("gallery_photos").update({ has_thumb: true }).eq("id", p.id);
        } catch { /* try again next time */ }
        setFixing({ done: ++done, total: todo.length });
      }
      setFixing(null); fixingRef.current = false;
      loadPhotos();
    })();
  }, [photos, loadPhotos]);
  const loadFeedback = useCallback(async () => {
    const [f, c, dls, vw] = await Promise.all([
      supabase.from("gallery_favorites").select("*").eq("gallery_id", id),
      supabase.from("gallery_comments").select("*").eq("gallery_id", id).order("created_at", { ascending: true }),
      supabase.from("gallery_downloads").select("*").eq("gallery_id", id).order("created_at", { ascending: false }),
      supabase.from("gallery_views").select("*").eq("gallery_id", id).order("created_at", { ascending: false }).limit(2000),
    ]);
    setFavs(f.data || []); setComments(c.data || []); setDownloads(dls.data || []); setViews(vw.data || []);
  }, [id]);
  useEffect(() => { loadFeedback(); }, [loadFeedback]);
  const favCount = useMemo(() => favs.reduce((m, f) => ({ ...m, [f.photo_id]: (m[f.photo_id] || 0) + 1 }), {}), [favs]);
  const noteCount = useMemo(() => comments.reduce((m, c) => ({ ...m, [c.photo_id]: (m[c.photo_id] || 0) + 1 }), {}), [comments]);
  useEffect(() => {
    const h = (e) => { if (e.key === "Escape" && !setModal && !delSet && !splitSet && !delGal && !preview && viewer < 0) { flush(); onClose(); } };
    document.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", h); document.body.style.overflow = ""; };
  }, [flush, onClose, setModal, delSet, splitSet, delGal, preview, viewer]);

  const setPhotosInSet = useMemo(() => photos.filter((p) => p.set_id === sub.photos && (!onlyFavs || favCount[p.id])), [photos, sub.photos, onlyFavs, favCount]);
  const vlist = viewList || setPhotosInSet;
  if (!g || !d) return null;
  const c = client(g.client_id);
  const published = g.status === "delivered";
  const currentSet = d.sets.find((s) => s.id === sub.photos) || d.sets[0];
  const coverUrl = publicUrl(d.cover_path) || (photos[0] && publicUrl(photos[0].path));
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }));
  const setDesign = (k, v) => setD((x) => ({ ...x, design: { ...x.design, [k]: v } }));
  const setGrid = (k, v) => setD((x) => ({ ...x, design: { ...x.design, grid: { ...x.design.grid, [k]: v } } }));
  const setS = (k, v) => setD((x) => ({ ...x, settings: { ...x.settings, [k]: v } }));
  const setDl = (k, v) => setD((x) => ({ ...x, settings: { ...x.settings, download: { ...x.settings.download, [k]: v } } }));
  const setFav = (k, v) => setD((x) => ({ ...x, settings: { ...x.settings, favorite: { ...x.settings.favorite, [k]: v } } }));
  const close = async () => { await flush(); onClose(); };

  async function upload(files, force = false) {
    const all = [...files];
    // Same file name already in this gallery? Ask first, so nothing is uploaded twice
    if (!force) {
      const have = new Set(photos.map((p) => String(p.name || "").toLowerCase()));
      const names = all.filter((f) => have.has(f.name.toLowerCase())).map((f) => f.name);
      if (names.length) { setDupes({ files: all, names }); return; }
    }
    const raws = all.filter((f) => isRaw(f.name));
    if (raws.length && plan !== "studio") {
      toast(tx("RAW files are part of the Studio plan. Upload JPGs, or upgrade to Studio."));
      ui?.openUpgrade?.("studio");
    }
    const list = all.filter((f) => /^image\//.test(f.type) || /^video\//.test(f.type) || isVideo(f.name) || (plan === "studio" && isRaw(f.name)));
    // In file-name order, numbers counted properly: IMG_2, IMG_10, IMG_123, IMG_124 (not in the order the computer happened to hand them over)
    const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    list.sort((a, b) => byName.compare(a.name, b.name));
    if (!list.length) { if (!raws.length) toast(tx("Add photos (JPG, PNG, WebP, HEIC) or videos (MP4, MOV).")); return; }
    // Storage limit for the plan (Free 500 MB, Pro 100 GB, Studio 1 TB, plus any extra storage)
    const batch = list.reduce((n, f) => n + f.size, 0);
    try {
      const { data: q } = await supabase.rpc("storage_quota");
      if (q && q.limit != null && Number(q.used) + batch > Number(q.limit)) {
        toast(tx("Not enough storage: {used} of {limit} used. Upgrade for more space.", { used: fmtBytes(Number(q.used)), limit: fmtBytes(Number(q.limit)) }));
        ui?.openUpgrade?.(plan === "free" ? "pro" : "studio");
        return;
      }
    } catch { /* limits not switched on yet */ }
    setUploading({ done: 0, total: list.length, failed: 0, sent: 0, bytes: batch, speed: 0 });
    // Live progress: bytes sent per file, shown on each tile and in the top bar (refreshed 4 times a second)
    const sentBy = new Array(list.length).fill(0);
    const t0 = Date.now();
    const tick = setInterval(() => {
      const sent = sentBy.reduce((a, b) => a + b, 0), secs = (Date.now() - t0) / 1000;
      setUploading((u) => (u ? { ...u, sent, speed: secs > 0.5 ? sent / secs : 0 } : u));
      setPreviews((v) => v.map((x, j) => (x.state === "up" ? { ...x, pct: Math.min(99, Math.round((sentBy[j] / (list[j].size || 1)) * 100)) } : x)));
    }, 250);
    // Show every file straight away while it uploads
    const pv = list.map((f) => ({ key: f.name + f.size + Math.random(), name: f.name, url: /^image\/(jpeg|png|webp|gif)/.test(f.type) ? URL.createObjectURL(f) : "", state: "wait" }));
    setPreviews(pv);
    const start = photos.length;
    const setId = currentSet.id;
    const added = [];
    const failedFiles = [];
    let next = 0;
    // Four at a time: much faster than one by one, without choking a slow connection
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        const file = list[i];
        setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "up" } : x)));
        try {
          const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
          const path = `${studio.id}/${id}/${crypto.randomUUID ? crypto.randomUUID() : uid() + uid()}.${ext}`;
          const raw = isRaw(file.name);
          const vid = isVideo(file.name) || /^video\//.test(file.type);
          const t = raw ? { blob: null } : vid ? await makeVideoThumb(file) : await makeThumb(file);
          // Bad Wi-Fi: each file tries again by itself (up to 6 times, waiting longer each time, and waiting for the
          // connection to come back when it drops). Only real refusals (no space, not allowed) stop straight away.
          for (let attempt = 0; ; attempt++) {
            if (typeof navigator !== "undefined" && navigator.onLine === false) {
              setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "wait-net" } : x)));
              await new Promise((ok) => { const on = () => { window.removeEventListener("online", on); ok(); }; window.addEventListener("online", on); setTimeout(on, 60000); });
              setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "up" } : x)));
            }
            sentBy[i] = 0;
            const ups = [mediaPut(path, file, file.type || "application/octet-stream", (n) => { sentBy[i] = n; })];
            if (t.blob) ups.push(mediaPut(thumbPath(path), t.blob, "image/jpeg"));
            const [r1, r2] = await Promise.all(ups);
            const err = r1.error || r2?.error;
            if (!err) break;
            const fatal = /\((400|401|403|404|413)\)|storage|space|not allowed|too large/i.test(err.message || "");
            if (fatal || attempt >= 5) throw err;
            setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "retry", tries: attempt + 1 } : x)));
            await new Promise((ok) => setTimeout(ok, Math.min(30000, 2000 * 2 ** attempt)));
            setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "up" } : x)));
          }
          const row = { studio_id: studio.id, gallery_id: id, set_id: setId, path, name: file.name, width: t.width || null, height: t.height || null, position: start + i, bytes: file.size + (t.blob?.size || 0), has_thumb: !!t.blob };
          let { error: e2 } = await supabase.from("gallery_photos").insert(row);
          if (e2 && /bytes|has_thumb/.test(e2.message || "")) { delete row.bytes; delete row.has_thumb; ({ error: e2 } = await supabase.from("gallery_photos").insert(row)); }
          if (e2) throw e2;
          added.push(path);
          setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "done" } : x)));
          setUploading((u) => ({ ...u, done: u.done + 1 }));
        } catch (e) {
          setPreviews((v) => v.map((x, j) => (j === i ? { ...x, state: "fail" } : x)));
          setUploading((u) => ({ ...u, done: u.done + 1, failed: u.failed + 1 }));
          failedFiles.push(file);
          toast(tx("Couldn't upload {name}: {err}", { name: file.name, err: e.message }));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
    await loadPhotos();
    setPreviews((v) => { v.forEach((x) => x.url && URL.revokeObjectURL(x.url)); return []; });
    const { count } = await supabase.from("gallery_photos").select("id", { count: "exact", head: true }).eq("gallery_id", id);
    const patch = { photo_count: count ?? start + added.length };
    // First photos in an empty gallery become its cover
    if (!d.cover_path && added[0]) { set("cover_path", added[0]); patch.cover_path = added[0]; }
    await update("galleries", id, patch);
    clearInterval(tick);
    setUploading(null);
    setRetryList(failedFiles);
    if (added.length) toast(txn(added.length, "{n} file added", "{n} files added"), true);
  }
  const copyNames = async (list) => {
    const text = list.map((p) => p.name).join(", ");
    try { await navigator.clipboard.writeText(text); toast(txn(list.length, "{n} file name copied", "{n} file names copied"), true); }
    catch { window.prompt(tx("Copy these file names"), text); }
  };
  const sendReply = async (p) => {
    const body = reply.trim(); if (!body) return;
    const { data, error } = await supabase.from("gallery_comments").insert({ studio_id: studio.id, gallery_id: id, photo_id: p.id, from_client: false, author: studio.name || "", body: body.slice(0, 2000) }).select().single();
    if (error) return toast(error.message);
    setComments((c) => [...c, data]); setReply("");
  };
  // Delete fast: photos leave the screen at once, then go in batches (100 at a time, several in parallel)
  async function removePhotos(list, ask = true) {
    if (!list.length) return;
    if (ask && !window.confirm(list.length === 1 ? tx("Remove this photo from the gallery?") : tx("Remove {n} photos from the gallery?", { n: list.length }))) return;
    const gone = new Set(list.map((p) => p.id));
    setPhotos((ps) => ps.filter((p) => !gone.has(p.id)));
    setPicked(new Set()); setViewer(-1);
    if (list.some((p) => p.path === d.cover_path)) set("cover_path", "");
    const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
    const pool = async (jobs, size, fn) => { let k = 0; await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, async () => { while (k < jobs.length) await fn(jobs[k++]); })); };
    let done = 0, failed = 0;
    setDeleting({ done: 0, total: list.length });
    await pool(chunks(list.map((p) => p.id), 100), 4, async (ids) => {
      const { error } = await supabase.from("gallery_photos").delete().in("id", ids);
      if (error) failed += ids.length;
      done += ids.length; setDeleting({ done, total: list.length });
    });
    // Files are removed in the background; the photos are already gone from the gallery
    mediaRemove(list.flatMap((p) => [p.path, thumbPath(p.path)]));
    const fresh = await loadPhotos();
    await update("galleries", id, { photo_count: fresh.length });
    setDeleting(null);
    if (failed) toast(tx("{n} couldn't be removed. Try again.", { n: failed }));
    else toast(txn(list.length, "{n} photo removed", "{n} photos removed"), true);
  }
  async function movePhotos(list, setId) {
    const ids = list.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 100) await supabase.from("gallery_photos").update({ set_id: setId }).in("id", ids.slice(i, i + 100));
    setPicked(new Set());
    await loadPhotos();
    toast(tx("Moved to {name}", { name: d.sets.find((s) => s.id === setId)?.name }));
  }
  const togglePick = (pid) => setPicked((cur) => { const n = new Set(cur); n.has(pid) ? n.delete(pid) : n.add(pid); return n; });
  async function publish(next) {
    await flush();
    await update("galleries", id, next ? { status: "delivered", expires_on: d.expires_on || addDays(60) } : { status: "draft" });
    if (next && !d.expires_on) set("expires_on", addDays(60));
    toast(next ? tx("Gallery published") : tx("Gallery moved back to draft"), next);
  }
  // Send the gallery to an existing client or a new contact, by email from Jovita (publishes it first)
  // People to send to: picked from contacts and/or typed or pasted emails ("Ada <ada@x.com>, bayo@y.com" all work)
  const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
  function parseEmails(text) {
    const out = [], bad = [];
    String(text || "").split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean).forEach((part) => {
      const m = part.match(/^(.*?)<([^>]+)>$/);
      const words = m ? [m[2]] : part.split(/\s+/);
      const email = (m ? m[2] : words.find((w) => w.includes("@")) || "").trim().toLowerCase();
      const name = m ? m[1].trim().replace(/^"|"$/g, "") : words.filter((w) => !w.includes("@")).join(" ");
      if (EMAIL.test(email)) out.push({ email, name: name || clients.find((c) => (c.email || "").toLowerCase() === email)?.name || "" }); else bad.push(part);
    });
    return { out, bad };
  }
  const addTo = (list) => setSending((x) => { const have = new Set(x.to.map((t) => t.email)); return { ...x, to: [...x.to, ...list.filter((t) => !have.has(t.email) && have.add(t.email))] }; });
  function addPasted() {
    const { out, bad } = parseEmails(sending.paste);
    if (out.length) addTo(out);
    setSending((x) => ({ ...x, paste: bad.join(", ") }));
    if (bad.length) toast(txn(bad.length, "{n} address doesn't look right", "{n} addresses don't look right"));
  }
  // Step 1: check the list, then show the email before anything is sent
  function toPreview() {
    let list = sending.to;
    if (sending.paste.trim()) { const { out, bad } = parseEmails(sending.paste); if (bad.length) return toast(tx("Fix or remove: {list}", { list: bad.join(", ") })); const have = new Set(list.map((t) => t.email)); list = [...list, ...out.filter((t) => !have.has(t.email))]; }
    if (!list.length) return toast(tx("Pick a contact or type an email address."));
    setSending({ ...sending, to: list, paste: "", preview: true, incPw: sending.incPw ?? true, incPin: sending.incPin ?? true });
  }
  // Send the gallery to everyone on the list, each with their own link (publishes it first)
  async function sendGallery() {
    const s0 = sending;
    let list = s0.to;
    if (s0.paste.trim()) { const { out, bad } = parseEmails(s0.paste); if (bad.length) return toast(tx("Fix or remove: {list}", { list: bad.join(", ") })); const have = new Set(list.map((t) => t.email)); list = [...list, ...out.filter((t) => !have.has(t.email))]; }
    if (!list.length) return toast(tx("Pick a contact or type an email address."));
    setSending({ ...s0, to: list, paste: "", busy: true, progress: 0 });
    try {
      await flush();
      if (s0.save) {
        const known = new Set(clients.map((x) => (x.email || "").toLowerCase()));
        for (const t of list) if (!t.cid && !known.has(t.email)) { await insert("clients", { name: t.name || t.email.split("@")[0], email: t.email, phone: "", city: "", status: "client" }); known.add(t.email); }
      }
      if (!published) await publish(true);
      const results = [];
      let k = 0, done = 0;
      const one = async (t) => {
        try {
          const { data: inv, error } = await supabase.from("gallery_invites").upsert([{ studio_id: studio.id, gallery_id: id, email: t.email, name: t.name }], { onConflict: "gallery_id,email", ignoreDuplicates: false }).select().single();
          if (error) throw error;
          const r = await sendEmail("gallery", { gallery_id: id, invite_id: inv.id, include_password: !!s0.incPw, include_pin: !!s0.incPin });
          results.push({ to: t, link: galleryLink(inv.token), ok: r.ok, reason: r.reason });
        } catch (e) { results.push({ to: t, ok: false, reason: e.message }); }
        done++; setSending((x) => x && { ...x, progress: done });
      };
      await Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => { while (k < list.length) await one(list[k++]); }));
      const sent = results.filter((r) => r.ok).length;
      setSending((x) => x && { ...x, busy: false, results });
      if (sent) toast(txn(sent, "Sent to {n} person", "Sent to {n} people"), true);
    } catch (e) { setSending((x) => x && { ...x, busy: false, results: list.map((t) => ({ to: t, ok: false, reason: e.message })) }); }
  }
  const copyPw = async (pw) => {
    try { await navigator.clipboard.writeText(pw); toast(tx("Password copied"), true); } catch { window.prompt(tx("Copy this password"), pw); }
  };
  const copyLink = async () => {
    if (!published) await publish(true);
    const link = publicGalleryLink(g);
    try { await navigator.clipboard.writeText(link); toast(tx("Link copied. Paste it anywhere."), true); } catch { window.prompt(tx("Copy this link"), link); }
  };
  function saveSet() {
    const name = setModal.name.trim();
    if (!name) return toast(tx("Give the set a name."));
    if (setModal.id) set("sets", d.sets.map((s) => (s.id === setModal.id ? { ...s, name, description: setModal.description } : s)));
    else { const nid = uid(); set("sets", [...d.sets, { id: nid, name, description: setModal.description }]); setSub((x) => ({ ...x, photos: nid })); }
    setSetModal(null);
  }
  // Delete a set (folder): choose to delete its photos too, or keep them by moving them to another set
  const deleteSet = (s) => setDelSet(s);
  async function doDeleteSet(mode) {
    const s = delSet; setDelSet(null);
    const inSet = photos.filter((p) => p.set_id === s.id);
    const others = d.sets.filter((x) => x.id !== s.id);
    if (mode === "photos" && inSet.length) await removePhotos(inSet, false);
    if (mode === "move" && inSet.length) { await supabase.from("gallery_photos").update({ set_id: others[0].id }).eq("gallery_id", id).eq("set_id", s.id); await loadPhotos(); }
    if (others.length) { set("sets", others); setSub((x) => ({ ...x, photos: others[0].id })); }
    else if (mode === "photos") toast(tx("Set emptied. A gallery keeps at least one set."), true);
  }
  // Turn a set (folder) into its own gallery: its photos MOVE there (same files, nothing uploaded twice),
  // and the new gallery starts as a draft with the same client, project, design and settings.
  async function doSplitSet() {
    const s = splitSet; if (!s) return;
    setSplitBusy(true);
    try {
      await flush();
      const inSet = photos.filter((p) => p.set_id === s.id);
      const ng = await insert("galleries", {
        project_id: g.project_id || null, client_id: g.client_id || null, title: splitName.trim() || s.name, status: "draft",
        event_date: d.event_date || null, design: d.design, settings: d.settings,
        sets: [{ id: s.id, name: s.name, description: s.description || "" }],
        cover_path: inSet[0]?.path || null, photo_count: inSet.length,
      });
      const ids = inSet.map((p) => p.id);
      for (let i = 0; i < ids.length; i += 100) {
        const { error } = await supabase.from("gallery_photos").update({ gallery_id: ng.id }).eq("gallery_id", id).in("id", ids.slice(i, i + 100));
        if (error) throw error;
        // Their hearts and notes go with them
        await supabase.from("gallery_favorites").update({ gallery_id: ng.id }).eq("gallery_id", id).in("photo_id", ids.slice(i, i + 100)).then(() => {}, () => {});
      }
      const others = d.sets.filter((x) => x.id !== s.id);
      const left = photos.length - inSet.length;
      const patch = { sets: others, photo_count: left };
      if (inSet.some((p) => p.path === d.cover_path)) { patch.cover_path = photos.find((p) => p.set_id !== s.id)?.path || null; set("cover_path", patch.cover_path || ""); }
      set("sets", others); setSub((x) => ({ ...x, photos: others[0].id }));
      await update("galleries", id, patch);
      await loadPhotos(); await reload();
      setSplitSet(null);
      toast(txn(inSet.length, "\"{name}\" is now its own gallery, with {n} photo", "\"{name}\" is now its own gallery, with {n} photos", { name: splitName.trim() || s.name }), true);
      if (ui?.setOpenGallery) { onClose(); setTimeout(() => ui.setOpenGallery(ng.id), 50); }
    } catch (e) { toast(e.message || tx("Couldn't make the new gallery. Try again.")); }
    setSplitBusy(false);
  }
  async function doDeleteGallery() {
    setDelBusy(true);
    try {
      const n = await deleteGalleryAll(id, remove);
      toast(txn(n, "Gallery deleted with {n} photo", "Gallery deleted with {n} photos"), true);
      onClose();
    } catch (e) { toast(tx("Couldn't delete the gallery: {err}", { err: e.message })); setDelBusy(false); }
  }

  const RAIL = [["photos", "image", "Photos"], ["design", "edit", "Design"], ["settings", "settings", "Settings"], ["share", "send", "Share"], ["activity", "chart", "Activity"]];
  const SUBS = {
    design: [["cover", "Cover", "image"], ["typography", "Typography", "file"], ["color", "Colour", "eye"], ["grid", "Grid", "folder"], ["watermark", "Watermark", "lock", (d.design.watermark?.kind || "none") !== "none"]],
    settings: [["general", "General", "settings"], ["privacy", "Privacy", "lock"], ["download", "Download", "download", d.settings.download.on], ["favorite", "Favourites", "heart", d.settings.favorite.on]],
    share: [["invite", "Invite people", "users"], ["link", "Gallery link", "link"]],
    activity: [["views", "View activity", "eye"], ["downloads", "Download activity", "download"], ["favorites", "Favourite activity", "heart"]],
  };
  const showPreview = tab === "design";

  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true" aria-label={d.title}>
      <div className="sheet">
        <header className="sheet-bar">
          <button type="button" className="x" onClick={close} aria-label={tx("Close")}><Icon name="x" /></button>
          <div className="sheet-title"><input className="ge-title-edit" value={d.title} onChange={(e) => set("title", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") { e.stopPropagation(); e.currentTarget.blur(); } }} placeholder={tx("Untitled gallery")} aria-label={tx("Gallery name")} title={tx("Click to rename")} size={Math.max(8, (d.title || "").length + 1)} /><span>{g.client_id ? c.name : tx("No client")}{d.event_date ? " · " + fdate(d.event_date) : ""}</span></div>
          <select className="ge-status" value={published ? "published" : "draft"} onChange={(e) => publish(e.target.value === "published")} aria-label={tx("Status")}>
            <option value="draft">{tx("Draft")}</option><option value="published">{tx("Published")}</option>
          </select>
          <SaveState status={status} />
          <span className="spacer" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { await flush(); setPreview(true); }}><Icon name="eye" />{tx("Preview")}</button>
          {published && <span className="pill p-success">{tx("Live")}</span>}
          <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await flush(); const cl = g.client_id && client(g.client_id); setSending({ to: cl?.email ? [{ email: cl.email.toLowerCase(), name: cl.name, cid: cl.id }] : [], paste: "", q: "", save: true, busy: false }); }}><Icon name="send" />{tx("Send or share")}</button>
        </header>

        <div className="ge">
          <aside className="ge-rail">
            <div className="ge-cover" style={coverUrl ? { backgroundImage: `url("${coverUrl}")` } : undefined}>{!coverUrl && <Icon name="image" />}</div>
            <div className="ge-tabs" role="tablist">
              {RAIL.map(([k, icon, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} title={tx(label)} aria-label={tx(label)} onClick={() => setTab(k)}><Icon name={icon} /></button>)}
            </div>
            {tab === "photos" ? (
              <div className="ge-sub">
                <div className="ge-sub-head"><span>{tx("Photo sets")}</span><button type="button" onClick={() => setSetModal({ name: "", description: "" })}><Icon name="plus" />{tx("Add set")}</button></div>
                {d.sets.map((s) => (
                  <div key={s.id} className="ge-set" aria-current={sub.photos === s.id}>
                    <button type="button" onClick={() => setSub((x) => ({ ...x, photos: s.id }))}>{s.name} <span className="count">({photos.filter((p) => p.set_id === s.id).length})</span></button>
                    <button type="button" className="ge-mini" onClick={() => setSetModal({ ...s })} aria-label={tx("Edit set {name}", { name: s.name })}><Icon name="edit" /></button>
                    {d.sets.length > 1 && <button type="button" className="ge-mini" onClick={() => { setSplitSet(s); setSplitName(s.name); }} aria-label={tx("Make \"{name}\" a new gallery", { name: s.name })} title={tx("Make it a new gallery")}><Icon name="image" /></button>}
                    <button type="button" className="ge-mini" onClick={() => deleteSet(s)} aria-label={tx("Delete set {name}", { name: s.name })} title={tx("Delete set")}><Icon name="trash" /></button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="ge-sub">
                <div className="ge-sub-head"><span>{tx(RAIL.find((r) => r[0] === tab)[2])}</span></div>
                {SUBS[tab].map(([k, label, icon, on]) => (
                  <button key={k} type="button" className="ge-subbtn" aria-current={sub[tab] === k} onClick={() => setSub((x) => ({ ...x, [tab]: k }))}>
                    <Icon name={icon} /><span>{tx(label)}</span>{on !== undefined && <span className={`ge-on ${on ? "on" : ""}`}>{on ? tx("ON") : tx("OFF")}</span>}
                  </button>
                ))}
              </div>
            )}
          </aside>

          <main className={`ge-main ${showPreview ? "with-preview" : ""}`}>
            <div className="ge-panel">
              {/* PHOTOS */}
              {tab === "photos" && (
                <>
                  <div className="set-head"><div><h2 className="h-m">{currentSet.name}</h2>{currentSet.description && <p className="sub" style={{ fontSize: 13 }}>{currentSet.description}</p>}</div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {favs.length > 0 && <button type="button" className="btn btn-ghost btn-sm" aria-pressed={onlyFavs} onClick={() => setOnlyFavs(!onlyFavs)}><Icon name="heart" />{onlyFavs ? tx("Show all") : tx("Client picks ({n})", { n: Object.keys(favCount).length })}</button>}
                      {onlyFavs && setPhotosInSet.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyNames(setPhotosInSet)}><Icon name="file" />{tx("Copy file names")}</button>}
                      {setPhotosInSet.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(picked.size === setPhotosInSet.length ? new Set() : new Set(setPhotosInSet.map((p) => p.id)))}>{picked.size === setPhotosInSet.length ? tx("Clear selection") : tx("Select all")}</button>}
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => fileRef.current?.click()} disabled={!!uploading}><Icon name="plus" />{tx("Add photos or videos")}</button>
                    </div>
                    <input ref={fileRef} type="file" accept={"image/*,video/mp4,video/quicktime,video/webm,.mov,.mp4,.m4v" + (plan === "studio" ? "," + RAW_EXT.map((e) => "." + e).join(",") : "")} multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ""; }} /></div>
                  {setPhotosInSet.length > 0 && !picked.size && !uploading && !deleting && <p className="sub ge-hint">{tx("Click a photo to select it. Double-click to open it.")}</p>}
                  {fixing && !uploading && <p className="sub" style={{ fontSize: 13 }}>{tx("Making fast previews for your client… {a} of {b}", { a: fixing.done, b: fixing.total })}</p>}
                  {deleting && <div className="ge-progress del" role="status"><span style={{ width: `${(deleting.done / deleting.total) * 100}%` }} /><b>{tx("Deleting {a} of {b}…", { a: deleting.done, b: deleting.total })}</b></div>}
                  {uploading && (() => {
                    const pct = uploading.bytes ? Math.min(100, Math.round((uploading.sent / uploading.bytes) * 100)) : Math.round((uploading.done / uploading.total) * 100);
                    const left = uploading.speed > 0 ? Math.max(0, (uploading.bytes - uploading.sent) / uploading.speed) : null;
                    const eta = left == null ? "" : left < 60 ? tx("{n}s left", { n: Math.ceil(left) }) : tx("about {n} min left", { n: Math.ceil(left / 60) });
                    return (
                      <div className="ge-progress" role="status" aria-live="polite"><span style={{ width: `${pct}%` }} />
                        <b>{tx("Uploading {a} of {b}", { a: Math.min(uploading.done + 1, uploading.total), b: uploading.total })} · {pct}%</b>
                        <em>{offline ? tx("Connection lost. It carries on by itself when you're back online.") : <>{fmtBytes(uploading.sent)} / {fmtBytes(uploading.bytes)}{uploading.speed ? ` · ${fmtBytes(uploading.speed)}/s` : ""}{eta ? ` · ${eta}` : ""}</>}</em></div>
                    );
                  })()}
                  {!uploading && retryList.length > 0 && (
                    <div className="ge-retry" role="status"><span>{txn(retryList.length, "{n} file didn't upload.", "{n} files didn't upload.")}</span>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => { const l = retryList; setRetryList([]); upload(l, true); }}>{tx("Try again")}</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRetryList([])}>{tx("Dismiss")}</button></div>
                  )}
                  {picked.size > 0 && (
                    <div className="ge-selbar" role="toolbar" aria-label={tx("Selected photos")}>
                      <b>{txn(picked.size, "{n} selected", "{n} selected")}</b>
                      <button type="button" onClick={() => setPicked(new Set())}><Icon name="x" />{tx("Deselect all")}</button>
                      {picked.size < setPhotosInSet.length && <button type="button" onClick={() => setPicked(new Set(setPhotosInSet.map((p) => p.id)))}><Icon name="check" />{tx("Select all")}</button>}
                      <span className="spacer" />
                      {picked.size === 1 && <button type="button" onClick={() => { const p = photos.find((x) => picked.has(x.id)); set("cover_path", p.path); setPicked(new Set()); toast(tx("Cover photo set")); }}><Icon name="star" />{tx("Set as cover")}</button>}
                      {d.sets.length > 1 && <select aria-label={tx("Move to set")} value="" onChange={(e) => e.target.value && movePhotos(photos.filter((x) => picked.has(x.id)), e.target.value)}><option value="">{tx("Move to…")}</option>{d.sets.filter((x) => x.id !== currentSet.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
                      <button type="button" className="danger" onClick={() => removePhotos(photos.filter((x) => picked.has(x.id)))}><Icon name="trash" />{tx("Delete")}</button>
                    </div>
                  )}
                  <div className={`ge-drop ${over ? "on" : ""} ${setPhotosInSet.length || previews.length ? "has" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
                    {setPhotosInSet.length || previews.length ? (
                      <div className={`ge-grid ${picked.size ? "picking" : ""}`}>
                        {previews.map((x) => (
                          <div className="ge-cell" key={x.key}>
                            <figure className={`ge-photo ge-up ${x.state}`}>
                              {x.url ? <img src={x.url} alt="" /> : <span className="ge-up-file"><Icon name="image" /></span>}
                              <span className="ge-up-state">{x.state === "done" ? <Icon name="check" /> : x.state === "fail" ? <Icon name="x" /> : <i className="ge-spin" />}</span>
                              {(x.state === "retry" || x.state === "wait-net") && <span className="ge-up-pct">{x.state === "retry" ? tx("Trying again ({n})", { n: x.tries }) : tx("Waiting for connection")}</span>}
                              {x.state === "up" && <span className="ge-up-bar" aria-hidden="true"><i style={{ width: `${x.pct || 2}%` }} /></span>}
                              {x.state === "up" && <span className="ge-up-pct">{x.pct || 0}%</span>}
                            </figure>
                          </div>
                        ))}
                        {setPhotosInSet.map((p, i) => {
                          const on = picked.has(p.id);
                          return (
                            <div className="ge-cell" key={p.id}>
                            <figure className={`ge-photo ${on ? "on" : ""} ${d.cover_path === p.path ? "is-cover" : ""}`}>
                              <button type="button" className="ge-hit" title={p.name} onClick={() => togglePick(p.id)} onDoubleClick={() => setViewer(i)} aria-pressed={on} aria-label={tx("Select {name}. Double-click to open.", { name: p.name })}>
                                <Thumb path={p.path} alt={p.name} thumb={p.has_thumb} />
                              </button>
                              <button type="button" className="ge-check" aria-pressed={on} onClick={() => togglePick(p.id)} aria-label={on ? tx("Unselect photo") : tx("Select photo")}><Icon name="check" /></button>
                              {d.cover_path === p.path && <span className="ge-badge">{tx("Cover")}</span>}
                              {(favCount[p.id] || noteCount[p.id]) && <span className="ge-marks">{favCount[p.id] ? <span title={tx("Client favourite")}><Icon name="heart" />{favCount[p.id] > 1 ? favCount[p.id] : ""}</span> : null}{noteCount[p.id] ? <span title={tx("Comments")}><Icon name="chat" />{noteCount[p.id]}</span> : null}</span>}
                              <button type="button" className="ge-more" onClick={() => setMenuFor(menuFor === p.id ? null : p.id)} aria-label={tx("More options")} aria-expanded={menuFor === p.id}>•••</button>
                              {menuFor === p.id && (
                                <div className="ge-menu" role="menu" onMouseLeave={() => setMenuFor(null)}>
                                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setViewer(i); }}><Icon name="eye" />{tx("Open")}</button>
                                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); set("cover_path", p.path); toast(tx("Cover photo set")); }}><Icon name="star" />{tx("Set as cover")}</button>
                                  <a role="menuitem" href={downloadUrl(p.path, p.name)} download={p.name} onClick={() => setMenuFor(null)}><Icon name="download" />{tx("Download")}</a>
                                  <button type="button" role="menuitem" onClick={() => { setMenuFor(null); copyNames([p]); }}><Icon name="file" />{tx("Copy file name")}</button>
                                  {d.sets.length > 1 && d.sets.filter((x) => x.id !== p.set_id).map((x) => <button key={x.id} type="button" role="menuitem" onClick={() => { setMenuFor(null); movePhotos([p], x.id); }}><Icon name="folder" />{tx("Move to {name}", { name: x.name })}</button>)}
                                  <button type="button" role="menuitem" className="danger" onClick={() => { setMenuFor(null); removePhotos([p]); }}><Icon name="trash" />{tx("Delete")}</button>
                                </div>
                              )}
                            </figure>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="ge-empty">
                        <Icon name="image" />
                        <b>{tx("Drag photos or videos here to upload")}</b>
                        <span className="sub">{tx("or")}</span>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>{tx("Choose from your computer")}</button>
                        <span className="sub" style={{ fontSize: 12 }}>{plan === "studio" ? tx("Photos (JPG, PNG, WebP, HEIC, RAW) and videos (MP4, MOV)") : tx("Photos (JPG, PNG, WebP, HEIC) and videos (MP4, MOV)")}</span>
                      </div>
                    )}
                  </div>

                </>
              )}

              {/* DESIGN */}
              {tab === "design" && sub.design === "cover" && (
                <><div className="set-head"><h2 className="h-m">{tx("Cover")}</h2><span className="sub" style={{ fontSize: 13 }}>{tx("Pick a cover photo with the star on any photo.")}</span></div>
                  <div className="ge-tiles">{COVERS.map(([k, l]) => <Tile key={k} on={d.design.cover === k} onClick={() => setDesign("cover", k)} label={tx(l)}><CoverArt k={k} url={coverUrl} /></Tile>)}</div></>
              )}
              {tab === "design" && sub.design === "typography" && (
                <><h2 className="h-m">{tx("Typography")}</h2>
                  <div className="ge-tiles">{Object.entries(FONTS).map(([k, f]) => <Tile key={k} on={d.design.font === k} onClick={() => setDesign("font", k)} label={tx(f[0])}><span className="fa"><b style={{ fontFamily: f[2], fontWeight: f[3], textTransform: f[4], letterSpacing: `${f[5]}em` }}>{tx(f[0])}</b><small>{tx(f[1])}</small></span></Tile>)}</div></>
              )}
              {tab === "design" && sub.design === "color" && (
                <><h2 className="h-m">{tx("Colour")}</h2>
                  <div className="ge-tiles">{Object.entries(PALETTES).map(([k, p]) => <Tile key={k} on={d.design.palette === k} onClick={() => setDesign("palette", k)} label={tx(p[0])}><span className="pa">{p.slice(1).map((col) => <i key={col} style={{ background: col }} />)}</span></Tile>)}</div></>
              )}
              {tab === "design" && sub.design === "watermark" && (() => {
                const wm = { ...WM_DEFAULT, ...(d.design.watermark || {}) };
                const setWm = (patch) => setDesign("watermark", { ...wm, ...patch });
                const paid = (studio.plan || "free") !== "free";
                const saved = Array.isArray(studio.watermarks) ? studio.watermarks : [];
                const sample = coverUrl;
                return (
                  <><h2 className="h-m">{tx("Watermark")}</h2>
                    <p className="sub" style={{ fontSize: 13 }}>{tx("Shown over every photo on your client's page. Downloads stay clean, so switch off downloads while your client is still choosing.")}</p>
                    {saved.length > 0 && <div className="field"><label htmlFor="wm-saved">{tx("Your saved designs")}</label>
                      <select id="wm-saved" value="" onChange={(e) => { const x = saved.find((y) => y.id === e.target.value); if (x) { const { id: _i, name: _n, ...rest } = x; setWm(rest); toast(tx("Design applied")); } }}><option value="">{tx("Use a saved design…")}</option>{saved.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>}
                    <div className="seg" role="group" aria-label={tx("Watermark")}>
                      {[["none", "None"], ["text", "Text"], ["logo", "Logo"]].map(([k, l]) => <button key={k} type="button" aria-pressed={wm.kind === k} onClick={() => {
                        if (k === "logo" && !paid) { toast(tx("Your logo as a watermark is part of Pro and Studio.")); ui?.openUpgrade?.("pro"); return; }
                        if (k === "logo" && !studio.logo_path) { toast(tx("Add your logo in Settings › Your studio first.")); return; }
                        setWm({ kind: k, ...(k === "logo" ? { logo_path: studio.logo_path } : {}), ...(k === "text" && !wm.text ? { text: `© ${studio.name || ""}`.trim() } : {}) });
                      }}>{tx(l)}</button>)}
                    </div>
                    {wm.kind !== "none" && <>
                      {wm.kind === "text" && <div className="field"><label htmlFor="wm-text">{tx("Text")}</label><input id="wm-text" value={wm.text} maxLength={60} onChange={(e) => setWm({ text: e.target.value })} /></div>}
                      <div className="field"><label>{tx("Position")}</label>
                        <div className="wm-pos">{WM_POS.map(([k, l]) => <button key={k} type="button" aria-pressed={wm.pos === k} onClick={() => setWm({ pos: k })}>{tx(l)}</button>)}</div></div>
                      <div className="field"><label htmlFor="wm-size">{tx("Size")}</label><div className="wm-range"><input id="wm-size" type="range" min="5" max="60" value={wm.size} onChange={(e) => setWm({ size: Number(e.target.value) })} /><b>{wm.size}%</b></div></div>
                      <div className="field"><label htmlFor="wm-op">{tx("Strength")}</label><div className="wm-range"><input id="wm-op" type="range" min="10" max="90" value={wm.opacity} onChange={(e) => setWm({ opacity: Number(e.target.value) })} /><b>{wm.opacity}%</b></div></div>
                      {sample && <div className="field"><label>{tx("Preview")}</label><div className="wm-preview"><span {...(wmProps(wm, studio.name) || {})}><img src={sample} alt="" /></span></div></div>}
                      <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-start" }} onClick={async () => {
                        const name = window.prompt(tx("Name this design, e.g. \"Logo, bottom right\""), wm.kind === "logo" ? tx("Logo") : wm.text);
                        if (!name) return;
                        try { await updateStudio({ watermarks: [...saved, { id: Math.random().toString(36).slice(2, 9), name: name.slice(0, 40), ...wm }].slice(-12) }); toast(tx("Design saved. Use it on any gallery."), true); }
                        catch (e) { toast(e.message); }
                      }}><Icon name="star" />{tx("Save this design")}</button>
                    </>}</>
                );
              })()}
              {tab === "design" && sub.design === "grid" && (
                <><h2 className="h-m">{tx("Grid")}</h2>
                  {[["style", "Grid style", [["vertical", "Vertical"], ["horizontal", "Horizontal"]]], ["size", "Thumbnail size", [["regular", "Regular"], ["large", "Large"]]], ["spacing", "Grid spacing", [["regular", "Regular"], ["large", "Large"]]]].map(([k, label, opts]) => (
                    <div key={k} className="field"><label>{tx(label)}</label>
                      <div className="ge-tiles two">{opts.map(([v, l]) => <Tile key={v} on={d.design.grid[k] === v} onClick={() => setGrid(k, v)} label={tx(l)}><span className={`ga ga-${k}-${v}`}><i /><i /><i /><i /></span></Tile>)}</div></div>
                  ))}</>
              )}

              {/* SETTINGS */}
              {tab === "settings" && sub.settings === "general" && (
                <><h2 className="h-m">{tx("General settings")}</h2>
                  <div className="field"><label htmlFor="ge-title">{tx("Gallery name")}</label><input id="ge-title" value={d.title} onChange={(e) => set("title", e.target.value)} /></div>
                  <div className="form-grid">
                    <div className="field"><label htmlFor="ge-date">{tx("Event date")}</label><input id="ge-date" type="date" value={d.event_date} onChange={(e) => set("event_date", e.target.value)} /></div>
                    <div className="field"><label htmlFor="ge-exp">{tx("Expiry date")}</label><input id="ge-exp" type="date" value={d.expires_on} onChange={(e) => set("expires_on", e.target.value)} /><span className="help">{tx("After this, clients can't open the gallery. Leave blank to keep it open.")}</span></div>
                  </div>
                  <div className="field"><label htmlFor="ge-slug">{tx("Gallery link")}</label>
                    <div className="ge-slug"><span>{studioBase(studio).replace(/^https?:\/\//, "")}/</span><input id="ge-slug" value={d.slug} onChange={(e) => set("slug", slugify(e.target.value))} aria-describedby="ge-slug-help" /></div>
                    <span className="help" id="ge-slug-help">{takenSlugs.includes(slugify(d.slug)) ? tx("Another of your galleries has this link, so this one uses {slug}.", { slug: freeSlug(d.slug, takenSlugs) }) : tx("A short, memorable address for your client.")}</span></div>
                  <div className="field"><label htmlFor="ge-tags">{tx("Category tags")}</label>
                    <input id="ge-tags" value={d.settings.tags.join(", ")} onChange={(e) => setS("tags", e.target.value.split(",").map((s) => s.trimStart()).filter((s, i, a) => s || i === a.length - 1))} placeholder={tx("e.g. wedding, outdoor, summer")} />
                    <span className="help">{tx("Separate with commas. Helps you find galleries later.")}</span></div>
                  <div className="field"><label>{tx("Watermark")}</label>
                    <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => { setTab("design"); setSub((x) => ({ ...x, design: "watermark" })); }}><Icon name="lock" />{(d.design.watermark?.kind || "none") === "none" ? tx("Add a watermark") : tx("Edit watermark")}</button></div>
                  <div className="ge-danger"><div><b>{tx("Delete this gallery")}</b><p className="sub">{tx("Removes the gallery, all its sets and photos, favourites, notes and links. This can't be undone.")}</p></div>
                    <button type="button" className="btn btn-danger" onClick={() => setDelGal(true)}><Icon name="trash" />{tx("Delete gallery")}</button></div></>
              )}
              {tab === "settings" && sub.settings === "privacy" && (
                <><h2 className="h-m">{tx("Privacy")}</h2>
                  <div className="field"><label htmlFor="ge-pw">{tx("Gallery password")}</label>
                    <div className="ge-slug"><input id="ge-pw" value={d.settings.password} onChange={(e) => setS("password", e.target.value)} placeholder={tx("Add a password")} />{String(d.settings.password || "").trim() && <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyPw(String(d.settings.password).trim())} aria-label={tx("Copy password")}><Icon name="copy" />{tx("Copy")}</button>}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setS("password", Math.random().toString(36).slice(2, 8))}>{tx("Generate")}</button></div>
                    <span className="help">{tx("Visitors need this password to see the gallery.")}</span></div>
                  <div className="switch"><div><b>{tx("Show on your homepage")}</b><span>{tx("List this gallery on your public portfolio page.")}</span></div><Toggle on={d.settings.show_home} label={tx("Show on homepage")} onChange={(v) => setS("show_home", v)} /></div>
                  <div className="switch"><div><b>{tx("Client-only sets")}</b><span>{tx("Your client can see private sets and hide photos from guests.")}</span></div><Toggle on={d.settings.exclusive} label={tx("Client-only sets")} onChange={(v) => setS("exclusive", v)} /></div>
                  {(() => {
                    // Gate: the gallery stays locked until the contract is signed and / or the invoices are paid
                    const gate = d.settings.gate || {};
                    const pr = projects.find((x) => x.id === g.project_id);
                    const owed = pr ? invoices.filter((i) => i.project_id === pr.id && i.kind !== "quote" && i.status === "sent").reduce((a, i) => a + Math.max(0, Number(i.amount) - Number(i.amount_paid || 0)), 0) : 0;
                    const locked = pr && ((gate.contract && !pr.contract_signed) || (gate.paid && owed > 0.009));
                    return (
                      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <b>{tx("Open the gallery only when…")}</b>
                        {!pr ? <p className="sub" style={{ fontSize: 13 }}>{tx("Link this gallery to a project to use this. It checks that project's contract and invoices.")}</p> : <>
                          <div className="switch"><div><b>{tx("The contract is signed")}</b><span>{pr.contract_signed ? tx("Signed") : tx("Not signed yet")}</span></div><Toggle on={!!gate.contract} label={tx("The contract is signed")} onChange={(v) => setS("gate", { ...gate, contract: v })} /></div>
                          <div className="switch"><div><b>{tx("Everything is paid")}</b><span>{owed > 0.009 ? tx("{amount} still owed", { amount: new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(owed) }) : tx("Nothing owed")}</span></div><Toggle on={!!gate.paid} label={tx("Everything is paid")} onChange={(v) => setS("gate", { ...gate, paid: v })} /></div>
                          {(gate.contract || gate.paid) && <p className="sub" style={{ fontSize: 13 }}>{locked ? tx("Right now your client sees a lock screen asking them to sign or pay. It opens by itself once that's done.") : tx("Everything's done, so the gallery is open.")}</p>}
                        </>}
                      </div>
                    );
                  })()}</>
              )}
              {tab === "settings" && sub.settings === "download" && (
                <><h2 className="h-m">{tx("Download")}</h2>
                  <div className="switch"><div><b>{tx("Photo download")}</b><span>{tx("Let visitors download photos from the gallery.")}</span></div><Toggle on={d.settings.download.on} label={tx("Photo download")} onChange={(v) => setDl("on", v)} /></div>
                  {d.settings.download.on && (
                    <div className="field"><label>{tx("Download sizes")}</label>
                      <div className="ge-sizes">
                        <label className="check"><input type="checkbox" checked={d.settings.download.high} onChange={(e) => setDl("high", e.target.checked)} />{tx("High resolution")}</label>
                        <div className="chips">{[["original", "Original"], ["3600", "3600px"]].map(([v, l]) => <button key={v} type="button" className="chip" aria-pressed={d.settings.download.high_size === v} disabled={!d.settings.download.high} onClick={() => setDl("high_size", v)}>{tx(l)}</button>)}</div>
                        <label className="check"><input type="checkbox" checked={d.settings.download.web} onChange={(e) => setDl("web", e.target.checked)} />{tx("Web size")}</label>
                        <div className="chips">{["2048", "1024", "640"].map((v) => <button key={v} type="button" className="chip" aria-pressed={d.settings.download.web_size === v} disabled={!d.settings.download.web} onClick={() => setDl("web_size", v)}>{v}px</button>)}</div>
                      </div></div>
                  )}
                  <div className="switch"><div><b>{tx("Video download")}</b><span>{tx("Let visitors save videos for offline viewing.")}</span></div><Toggle on={d.settings.download.video} label={tx("Video download")} onChange={(v) => setDl("video", v)} /></div>
                  <div className="switch"><div><b>{tx("Download PIN")}</b><span>{tx("Visitors enter a 4-digit PIN to download.")}</span></div><Toggle on={d.settings.download.pin_on} label={tx("Download PIN")} onChange={(v) => setDl("pin_on", v)} /></div>
                  {d.settings.download.pin_on && <div className="ge-slug ge-pin"><b className="num">{d.settings.download.pin}</b><button type="button" className="btn btn-ghost btn-sm" onClick={() => setDl("pin", String(1000 + Math.floor(Math.random() * 9000)))}>{tx("Reset PIN")}</button></div>}</>
              )}
              {tab === "settings" && sub.settings === "favorite" && (
                <><h2 className="h-m">{tx("Favourites")}</h2>
                  <div className="switch"><div><b>{tx("Favourite photos")}</b><span>{tx("Clients heart their picks. Their picks start your editing clock.")}</span></div><Toggle on={d.settings.favorite.on} label={tx("Favourite photos")} onChange={(v) => setFav("on", v)} /></div>
                  <div className="switch"><div><b>{tx("Favourite notes")}</b><span>{tx("Clients can add a note to a photo they love, like \"crop tighter\".")}</span></div><Toggle on={d.settings.favorite.notes} label={tx("Favourite notes")} onChange={(v) => setFav("notes", v)} /></div></>
              )}

              {/* SHARE: invite by email, track who viewed */}
              {tab === "share" && <GalleryShare g={g} view={sub.share} published={published} publish={publish} />}

              {/* ACTIVITY */}
              {tab === "activity" && (
                <><h2 className="h-m">{sub.activity === "views" ? tx("View activity") : sub.activity === "downloads" ? tx("Download activity") : tx("Favourite activity")}</h2>
                  {sub.activity === "views" && views.length > 0 ? (
                    <div className="ge-picks">
                      <p className="sub">{txn(views.length, "Opened {n} time so far", "Opened {n} times so far")} · {txn(new Set(views.map((v) => v.viewer)).size, "{n} person", "{n} people")}</p>
                      {Object.entries(views.reduce((m, x) => { (m[x.viewer] ||= []).push(x); return m; }, {})).map(([who, list]) => {
                        // One row per person; open it to see each visit
                        const email = who.includes("@") ? who : "";
                        const name = list.find((x) => x.viewer_name && !/^\d{3,6}$/.test(x.viewer_name))?.viewer_name || "";
                        const key = "v:" + who, isOpen = openDl === key;
                        const at = (t) => `${fdate(t)} ${new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
                        return (
                          <section key={key} className={`card ge-pick-card ${isOpen ? "open" : ""}`}>
                            <button type="button" className="ge-pick-head" aria-expanded={isOpen} onClick={() => setOpenDl(isOpen ? null : key)}>
                              <span className="ge-pick-who">
                                <b>{email || name || tx("A visitor (no email yet)")}</b>
                                <small className="sub">{[txn(list.length, "Opened {n} time", "Opened {n} times"), email && name ? name : "", tx("last {date}", { date: at(list[0].created_at) }), list.length > 1 ? tx("first {date}", { date: at(list[list.length - 1].created_at) }) : ""].filter(Boolean).join(" · ")}</small>
                              </span>
                              <span className="ge-pick-chev"><Icon name="arrow" /></span>
                            </button>
                            {isOpen && (
                              <ul className="ge-dl-list">
                                {list.map((x) => <li key={x.id}><Icon name="eye" /><span>{tx("Opened the gallery")}</span><small className="sub">{at(x.created_at)}</small></li>)}
                              </ul>
                            )}
                          </section>
                        );
                      })}
                    </div>
                  ) : sub.activity === "downloads" && downloads.length > 0 ? (
                    <div className="ge-picks">
                      <p className="sub">{txn(downloads.reduce((n, x) => n + (x.files || 1), 0), "{n} file downloaded so far", "{n} files downloaded so far")}</p>
                      {Object.entries(downloads.reduce((m, x) => { (m[x.viewer || "?"] ||= []).push(x); return m; }, {})).map(([who, list]) => {
                        // One row per person, by email; open it to see every file they downloaded
                        const email = who.includes("@") ? who : "";
                        const name = list.find((x) => x.viewer_name && !/^\d{3,6}$/.test(x.viewer_name))?.viewer_name || "";
                        const files = list.reduce((n, x) => n + (x.files || 1), 0);
                        const isOpen = openDl === who;
                        return (
                          <section key={who} className={`card ge-pick-card ${isOpen ? "open" : ""}`}>
                            <button type="button" className="ge-pick-head" aria-expanded={isOpen} onClick={() => setOpenDl(isOpen ? null : who)}>
                              <span className="ge-pick-who">
                                <b>{email || name || tx("A visitor (no email)")}</b>
                                <small className="sub">{[txn(files, "{n} file downloaded", "{n} files downloaded"), email && name ? name : "", tx("last {date}", { date: `${fdate(list[0].created_at)} ${new Date(list[0].created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` })].filter(Boolean).join(" · ")}</small>
                              </span>
                              <span className="ge-pick-chev"><Icon name="arrow" /></span>
                            </button>
                            {isOpen && (
                              <ul className="ge-dl-list">
                                {list.map((x) => (
                                  <li key={x.id}><Icon name="download" /><span>{x.kind === "zip" ? tx("{label} as a zip ({n} files)", { label: x.label || tx("All photos"), n: x.files }) : x.label}</span>
                                    <small className="sub">{fdate(x.created_at)} {new Date(x.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></li>
                                ))}
                              </ul>
                            )}
                          </section>
                        );
                      })}
                    </div>
                  ) : sub.activity === "favorites" && favs.length > 0 ? (
                    <div className="ge-picks">
                      {Object.entries(favs.reduce((m, f) => { (m[f.viewer] ||= []).push(f); return m; }, {})).sort(([, a], [, b]) => (a[0].via ? 1 : 0) - (b[0].via ? 1 : 0)).map(([who, list]) => {
                        const ps = photos.filter((p) => list.some((f) => f.photo_id === p.id));
                        const name = list.find((f) => f.viewer_name)?.viewer_name || "";
                        const email = who.includes("@") ? who : "";
                        const via = list.find((f) => f.via)?.via;
                        const withNotes = ps.filter((p) => noteCount[p.id]).length;
                        const isOpen = openWho === who;
                        return (
                          <section key={who} className={`card ge-pick-card ${isOpen ? "open" : ""}`}>
                            <button type="button" className="ge-pick-head" aria-expanded={isOpen} onClick={() => setOpenWho(isOpen ? null : who)}>
                              <span className="ge-pick-faces">{ps.slice(0, 3).map((p) => <Thumb key={p.id} path={p.path} thumb={p.has_thumb} />)}</span>
                              <span className="ge-pick-who">
                                <b>{email || name || tx("A visitor")}</b>
                                <small className="sub">{[txn(ps.length, "{n} photo selected", "{n} photos selected"), email && name ? name : "", withNotes ? txn(withNotes, "{n} with notes", "{n} with notes") : "", via ? tx("from {name}'s shared selection", { name: via }) : ""].filter(Boolean).join(" · ")}</small>
                              </span>
                              <span className="ge-pick-chev"><Icon name="arrow" /></span>
                            </button>
                            {isOpen && (
                              <>
                                <div className="ge-pick-grid">
                                  {ps.map((p, i) => (
                                    <button key={p.id} type="button" className="ge-pick-ph" onClick={() => { setViewList(ps); setViewer(i); }} aria-label={tx("Open {name}", { name: p.name || "" })}>
                                      <Thumb path={p.path} thumb={p.has_thumb} />
                                      {noteCount[p.id] > 0 && <span className="ge-pick-note"><Icon name="chat" />{noteCount[p.id]}</span>}
                                      <small>{p.name}</small>
                                    </button>
                                  ))}
                                </div>
                                <div className="ge-pick-actions"><button type="button" className="btn btn-secondary btn-sm" onClick={() => copyNames(ps)}><Icon name="file" />{tx("Copy file names")}</button></div>
                              </>
                            )}
                          </section>
                        );
                      })}
                    </div>
                  ) :
                  <div className="ge-empty ge-activity">
                    <Icon name={sub.activity === "views" ? "eye" : sub.activity === "downloads" ? "download" : "heart"} />
                    <b>{sub.activity === "views" ? tx("No one has opened it yet") : sub.activity === "downloads" ? txn(g.downloads || 0, "{n} download so far", "{n} downloads so far") : txn(g.favourites || 0, "{n} favourite so far", "{n} favourites so far")}</b>
                    <span className="sub">{sub.activity === "views" ? tx("Each time someone opens the gallery, you'll see who and when here. Only you can see this.") : sub.activity === "downloads" ? tx("Who downloaded what shows here once your client opens the gallery.") : tx("Your client's hearts and notes show here as they pick.")}</span>
                  </div>}</>
              )}
            </div>

            {showPreview && (
              <div className="ge-preview">
                <GalleryPreview d={d} photos={photos} studioName={studio.name} device={device} />
                <div className="ge-devices" role="group" aria-label={tx("Preview size")}>
                  <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>{tx("Desktop")}</button>
                  <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>{tx("Phone")}</button>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      {delSet && (() => { const n = photos.filter((p) => p.set_id === delSet.id).length; const other = d.sets.find((x) => x.id !== delSet.id); return (
        <div className="scrim modal-wrap" style={{ zIndex: 60 }} onMouseDown={(e) => e.target === e.currentTarget && setDelSet(null)} onKeyDown={(e) => e.key === "Escape" && setDelSet(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={tx("Delete set")}>
            <div className="set-head"><h2 className="h-l">{other ? tx("Delete \"{name}\"?", { name: delSet.name }) : tx("Empty \"{name}\"?", { name: delSet.name })}</h2><button type="button" className="x" onClick={() => setDelSet(null)} aria-label={tx("Close")}><Icon name="x" /></button></div>
            <p className="sub">{n ? txn(n, "This set has {n} photo.", "This set has {n} photos.") : tx("This set is empty.")}{!other && " " + tx("A gallery needs at least one set, so the set stays and only its photos are deleted.")}</p>
            <div className="ge-del-opts">
              {n > 0 && <button type="button" className="btn btn-danger" onClick={() => doDeleteSet("photos")}><Icon name="trash" />{other ? txn(n, "Delete set and its {n} photo", "Delete set and its {n} photos") : txn(n, "Delete its {n} photo", "Delete all {n} photos")}</button>}
              {other && <button type="button" className="btn btn-secondary" onClick={() => doDeleteSet("move")}>{n ? tx("Delete set, keep photos (move to \"{first}\")", { first: other.name }) : tx("Delete set")}</button>}
              <button type="button" className="btn btn-ghost" onClick={() => setDelSet(null)}>{tx("Cancel")}</button>
            </div>
          </div>
        </div>); })()}
      {splitSet && (() => { const n = photos.filter((p) => p.set_id === splitSet.id).length; return (
        <div className="scrim modal-wrap" style={{ zIndex: 60 }} onMouseDown={(e) => e.target === e.currentTarget && !splitBusy && setSplitSet(null)} onKeyDown={(e) => e.key === "Escape" && !splitBusy && setSplitSet(null)}>
          <form className="modal stack" role="dialog" aria-modal="true" aria-label={tx("Make it a new gallery")} onSubmit={(e) => { e.preventDefault(); doSplitSet(); }}>
            <div className="set-head"><h2 className="h-l">{tx("Make \"{name}\" a new gallery?", { name: splitSet.name })}</h2><button type="button" className="x" onClick={() => !splitBusy && setSplitSet(null)} aria-label={tx("Close")}><Icon name="x" /></button></div>
            <p className="sub">{txn(n, "Its {n} photo moves into a new gallery (nothing is uploaded again). It starts as a draft with the same client, design and settings, so you can check it before sending.", "Its {n} photos move into a new gallery (nothing is uploaded again). It starts as a draft with the same client, design and settings, so you can check it before sending.")}</p>
            <div className="field"><label htmlFor="split-name">{tx("New gallery name")}</label><input id="split-name" value={splitName} onChange={(e) => setSplitName(e.target.value)} autoFocus /></div>
            <p className="sub" style={{ fontSize: 13 }}>{tx("This gallery keeps its other sets. Links you've already sent for this gallery won't show these photos any more.")}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn btn-ghost" disabled={splitBusy} onClick={() => setSplitSet(null)}>{tx("Cancel")}</button>
              <button type="submit" className="btn btn-primary" disabled={splitBusy}>{splitBusy ? tx("Moving photos…") : tx("Make new gallery")}</button>
            </div>
          </form>
        </div>); })()}
      {delGal && (
        <div className="scrim modal-wrap" style={{ zIndex: 60 }} onMouseDown={(e) => e.target === e.currentTarget && !delBusy && setDelGal(false)} onKeyDown={(e) => e.key === "Escape" && !delBusy && setDelGal(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={tx("Delete gallery")}>
            <div className="set-head"><h2 className="h-l">{tx("Delete \"{name}\"?", { name: d.title })}</h2><button type="button" className="x" disabled={delBusy} onClick={() => setDelGal(false)} aria-label={tx("Close")}><Icon name="x" /></button></div>
            <p className="sub">{txn(photos.length, "The gallery and its {n} photo will be deleted for good, with its sets, favourites, notes and client links.", "The gallery and its {n} photos will be deleted for good, with its sets, favourites, notes and client links.")}</p>
            <div className="ge-del-opts">
              <button type="button" className="btn btn-danger" disabled={delBusy} onClick={doDeleteGallery}><Icon name="trash" />{delBusy ? tx("Deleting…") : tx("Delete gallery")}</button>
              <button type="button" className="btn btn-ghost" disabled={delBusy} onClick={() => setDelGal(false)}>{tx("Cancel")}</button>
            </div>
          </div>
        </div>
      )}
      {setModal && (
        <div className="scrim modal-wrap" style={{ zIndex: 60 }} onMouseDown={(e) => e.target === e.currentTarget && setSetModal(null)}>
          <form className="modal" role="dialog" aria-modal="true" aria-label={setModal.id ? tx("Edit set") : tx("New photo set")} onSubmit={(e) => { e.preventDefault(); saveSet(); }}>
            <div className="set-head"><h2 className="h-l">{setModal.id ? tx("Edit set") : tx("New photo set")}</h2><button type="button" className="x" onClick={() => setSetModal(null)} aria-label={tx("Close")}><Icon name="x" /></button></div>
            <div className="field"><label htmlFor="ge-sn">{tx("Set name")}</label><input id="ge-sn" autoFocus value={setModal.name} onChange={(e) => setSetModal({ ...setModal, name: e.target.value })} placeholder={tx("e.g. Ceremony, Reception, Getting ready")} /></div>
            <div className="field"><label htmlFor="ge-sd">{tx("Description")}</label><textarea id="ge-sd" maxLength={500} value={setModal.description} onChange={(e) => setSetModal({ ...setModal, description: e.target.value })} placeholder={tx("Optional")} /><span className="help">{setModal.description.length}/500 · {tx("Shown to clients viewing this set.")}</span></div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><button type="button" className="btn btn-ghost" onClick={() => setSetModal(null)}>{tx("Cancel")}</button><button className="btn btn-primary">{tx("Save")}</button></div>
          </form>
        </div>
      )}

      {viewer >= 0 && vlist[viewer] && (
        <div className="cg-light" role="dialog" aria-modal="true" aria-label={vlist[viewer].name} onClick={(e) => e.target === e.currentTarget && setViewer(-1)}
          onKeyDown={(e) => { if (e.key === "ArrowRight") setViewer((v) => Math.min(vlist.length - 1, v + 1)); if (e.key === "ArrowLeft") setViewer((v) => Math.max(0, v - 1)); if (e.key === "Escape") { e.stopPropagation(); setViewer(-1); } }} tabIndex={-1} ref={(el) => el?.focus()}>
          {isRaw(vlist[viewer].path) ? <span className="raw-tile big">RAW</span>
            : isVideo(vlist[viewer].path) ? <video key={vlist[viewer].id} src={publicUrl(vlist[viewer].path)} controls autoPlay playsInline poster={thumbUrl(vlist[viewer].path)} />
            : <img src={publicUrl(vlist[viewer].path)} alt={vlist[viewer].name} />}
          {(() => {
            const p = vlist[viewer];
            const notes = comments.filter((c) => c.photo_id === p.id);
            const lovers = favs.filter((f) => f.photo_id === p.id);
            return (
              <aside className="lb-notes" onClick={(e) => e.stopPropagation()}>
                <b className="lb-file">{p.name}</b>
                {lovers.length > 0 && <p className="lb-love"><Icon name="heart" />{tx("Favourite of {names}", { names: lovers.map((f) => f.viewer_name || tx("your client")).join(", ") })}</p>}
                <div className="lb-thread">
                  {notes.length ? notes.map((c) => <div key={c.id} className={`lb-note ${c.from_client ? "" : "me"}`}><small>{c.from_client ? c.author || tx("Client") : tx("You")}</small>{c.body}</div>)
                    : <p className="sub" style={{ fontSize: 13 }}>{tx("No comments on this one yet. Your client can leave notes like \"remove the sign in the back\".")}</p>}
                </div>
                <form className="lb-reply" onSubmit={(e) => { e.preventDefault(); sendReply(p); }}>
                  <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder={tx("Reply to your client…")} aria-label={tx("Reply")} onKeyDown={(e) => e.stopPropagation()} />
                  <button className="btn btn-primary btn-sm" disabled={!reply.trim()}><Icon name="send" /></button>
                </form>
              </aside>
            );
          })()}
          <button type="button" className="cg-x" onClick={() => setViewer(-1)} aria-label={tx("Close")}><Icon name="x" /></button>
          {viewer > 0 && <button type="button" className="cg-prev" onClick={() => setViewer(viewer - 1)} aria-label={tx("Previous photo")}>‹</button>}
          {viewer < vlist.length - 1 && <button type="button" className="cg-next" onClick={() => setViewer(viewer + 1)} aria-label={tx("Next photo")}>›</button>}
          <div className="ge-lb-bar">
            <span><b style={{ textTransform: "uppercase" }}>{vlist[viewer].name}</b> · {viewer + 1} / {vlist.length}</span>
            <a className="btn btn-secondary btn-sm" href={downloadUrl(vlist[viewer].path, vlist[viewer].name)} download={vlist[viewer].name}><Icon name="download" />{tx("Download")}</a>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { set("cover_path", vlist[viewer].path); toast(tx("Cover photo set")); }}><Icon name="star" />{tx("Set as cover")}</button>
            {!viewList && <button type="button" className="btn btn-secondary btn-sm" onClick={() => removePhotos([vlist[viewer]])}><Icon name="trash" />{tx("Delete")}</button>}
          </div>
        </div>
      )}

      {sending && (
        <div className="scrim modal-wrap" style={{ zIndex: 60 }} onMouseDown={(e) => e.target === e.currentTarget && setSending(null)}>
          {sending.results ? (() => { const R = sending.results, ok = R.filter((r) => r.ok), bad = R.filter((r) => !r.ok); return (
            <div className="modal" role="dialog" aria-modal="true" aria-label={bad.length ? tx("Not all sent") : tx("Sent")}>
              <div className={`send-result ${ok.length ? "ok" : "bad"}`}>
                <span className="send-ic"><Icon name={ok.length ? "check" : "x"} /></span>
                <h2 className="h-m">{!bad.length ? (ok.length === 1 ? tx("Sent!") : tx("Sent to all {n}!", { n: ok.length })) : ok.length ? tx("Sent to {a} of {b}", { a: ok.length, b: R.length }) : tx("The email didn't go out")}</h2>
                <p className="sub">{ok.length ? tx("Each person gets their own link in a minute. You'll see in Activity when they open it.") : tx("Reason: {reason}", { reason: bad[0]?.reason || tx("unknown") })}</p>
              </div>
              <div className="gs-results">
                {R.map((r) => (
                  <div key={r.to.email} className={`gs-res ${r.ok ? "ok" : "bad"}`}>
                    <Icon name={r.ok ? "check" : "x"} />
                    <span><b>{r.to.name || r.to.email}</b>{r.to.name && <small>{r.to.email}</small>}{!r.ok && <small className="err">{r.reason || tx("Not sent")}</small>}</span>
                    {r.link && <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(r.link); toast(tx("Link copied"), true); } catch { /* fine */ } }}><Icon name="link" />{tx("Copy link")}</button>}
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
                {bad.length > 0 && <button type="button" className="btn btn-secondary" onClick={() => setSending({ ...sending, results: null, to: bad.map((r) => r.to) })}>{tx("Try the failed ones again")}</button>}
                <button type="button" className="btn btn-ghost" onClick={() => setSending({ ...sending, results: null, to: [], paste: "" })}>{tx("Send to more people")}</button>
                <button type="button" className="btn btn-primary" onClick={() => setSending(null)}>{tx("Done")}</button>
              </div>
            </div>); })() : (() => {
            const picked = new Set(sending.to.map((t) => t.email));
            const ql = sending.q.trim().toLowerCase();
            const withEmail = clients.filter((cl) => cl.email);
            const shown = withEmail.filter((cl) => !ql || clientMatches(cl, ql));
            const toggle = (cl) => { const e = cl.email.toLowerCase(); setSending((x) => ({ ...x, to: picked.has(e) ? x.to.filter((t) => t.email !== e) : [...x.to, { email: e, name: cl.name, cid: cl.id }] })); };
            const newOnes = sending.to.filter((t) => !t.cid && !withEmail.some((c) => c.email.toLowerCase() === t.email)).length;
            return (
          <form className="modal gs-modal" role="dialog" aria-modal="true" aria-label={tx("Send or share")} onSubmit={(e) => { e.preventDefault(); if (sending.preview) sendGallery(); else toPreview(); }}>
            {sending.preview ? (() => {
              const pw = String(d.settings?.password || "").trim(), pinOn = d.settings.download.on && d.settings.download.pin_on && d.settings.download.pin;
              const first1 = (sending.to[0]?.name || "").split(" ")[0];
              return (<>
                <div className="set-head"><h2 className="h-m">{tx("Check the email")}</h2><button type="button" className="x" onClick={() => setSending(null)} aria-label={tx("Close")}><Icon name="x" /></button></div>
                <p className="sub" style={{ fontSize: 13, margin: 0 }}>{txn(sending.to.length, "Going to {n} person, each with their own link.", "Going to {n} people, each with their own link.")} {sending.to.slice(0, 3).map((t) => t.name || t.email).join(", ")}{sending.to.length > 3 ? "…" : ""}</p>
                {(pw || pinOn) && (
                  <div className="field"><label>{tx("Put in the email")}</label>
                    {pw && <label className="check"><input type="checkbox" checked={!!sending.incPw} onChange={(e) => setSending({ ...sending, incPw: e.target.checked })} />{tx("The gallery password ({pw})", { pw })}</label>}
                    {pinOn && <label className="check"><input type="checkbox" checked={!!sending.incPin} onChange={(e) => setSending({ ...sending, incPin: e.target.checked })} />{tx("The download PIN ({pin})", { pin: d.settings.download.pin })}</label>}
                  </div>
                )}
                <div className="gm-preview" aria-label={tx("Email preview")}>
                  <div className="gm-studio">{studio.name}</div>
                  <div className="gm-card">
                    <p className="gm-eyebrow">{tx("Gallery")}</p>
                    <h3>{first1 ? tx("{name}, your photos are here.", { name: first1 }) : tx("Your photos are here.")}</h3>
                    <p><b>{d.title || tx("Your gallery")}</b> {tx("is ready. Pick your favourites, download, and share.")}</p>
                    <div className="gm-row"><span>{tx("Photos")}</span><b>{photos.length}</b></div>
                    <div className="gm-row"><span>{tx("Available until")}</span><b>{d.expires_on ? fdate(d.expires_on) : tx("No expiry")}</b></div>
                    {pw && sending.incPw && <div className="gm-secret"><small>{tx("Gallery password")}</small><b>{pw}</b></div>}
                    {pinOn && sending.incPin && <div className="gm-secret"><small>{tx("Download PIN")}</small><b>{d.settings.download.pin}</b></div>}
                    <span className="gm-btn">{tx("Open my gallery")}</span>
                    <p>{tx("Thank you,")}<br /><b>{studio.name}</b></p>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-ghost" disabled={sending.busy} onClick={() => setSending({ ...sending, preview: false })}>{tx("Back")}</button>
                  <button className="btn btn-primary" disabled={sending.busy}><Icon name="send" />{sending.busy ? tx("Sending {a} of {b}…", { a: Math.min((sending.progress || 0) + 1, sending.to.length), b: sending.to.length }) : sending.to.length > 1 ? tx("Send to {n} people", { n: sending.to.length }) : tx("Send")}</button>
                </div>
              </>);
            })() : <>
            <div className="set-head"><h2 className="h-m">{tx("Send \"{title}\"", { title: d.title || tx("this gallery") })}</h2><button type="button" className="x" onClick={() => setSending(null)} aria-label={tx("Close")}><Icon name="x" /></button></div>
            <div className="field"><label>{sending.to.length ? txn(sending.to.length, "Sending to {n} person", "Sending to {n} people") : tx("Send to")}</label>
              {sending.to.length > 0 ? <div className="gs-chips">{sending.to.map((t) => <span key={t.email} className="gs-chip" title={t.email}>{t.name || t.email}<button type="button" onClick={() => setSending((x) => ({ ...x, to: x.to.filter((y) => y.email !== t.email) }))} aria-label={tx("Remove {name}", { name: t.name || t.email })}><Icon name="x" /></button></span>)}
                {sending.to.length > 1 && <button type="button" className="gs-clear" onClick={() => setSending((x) => ({ ...x, to: [] }))}>{tx("Clear all")}</button>}</div>
                : <p className="sub" style={{ fontSize: 13, margin: 0 }}>{tx("Tick contacts below, or type emails. Everyone gets their own link.")}</p>}
            </div>
            <div className="field"><label htmlFor="gs-paste">{tx("Type or paste emails")}</label>
              <div className="ge-slug"><input id="gs-paste" value={sending.paste} onChange={(e) => setSending({ ...sending, paste: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && sending.paste.trim()) { e.preventDefault(); addPasted(); } }} onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[,;\n]/.test(t)) { e.preventDefault(); const { out, bad } = parseEmails(t); addTo(out); setSending((x) => ({ ...x, paste: bad.join(", ") })); } }} placeholder={tx("ada@mail.com, bayo@mail.com")} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={addPasted} disabled={!sending.paste.trim()}>{tx("Add")}</button></div>
              <span className="help">{tx("Separate with commas or new lines. Paste a whole list at once.")}</span></div>
            {withEmail.length > 0 && <div className="field"><label htmlFor="gs-q">{tx("From your contacts")}</label>
              <div className="gs-pick">
                <div className="gs-pick-top"><input id="gs-q" value={sending.q} onChange={(e) => setSending({ ...sending, q: e.target.value })} placeholder={tx("Search contacts")} />
                  {shown.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { const all = shown.every((cl) => picked.has(cl.email.toLowerCase())); if (all) setSending((x) => ({ ...x, to: x.to.filter((t) => !shown.some((cl) => cl.email.toLowerCase() === t.email)) })); else addTo(shown.map((cl) => ({ email: cl.email.toLowerCase(), name: cl.name, cid: cl.id }))); }}>{shown.every((cl) => picked.has(cl.email.toLowerCase())) ? tx("Untick these") : tx("Tick all {n}", { n: shown.length })}</button>}</div>
                <div className="gs-list">{shown.length ? shown.map((cl) => <label key={cl.id} className="gs-row"><input type="checkbox" checked={picked.has(cl.email.toLowerCase())} onChange={() => toggle(cl)} /><span><b>{cl.name}</b><small>{cl.email}</small></span></label>) : <p className="sub" style={{ fontSize: 13, padding: 10 }}>{tx("No contact matches.")}</p>}</div>
              </div></div>}
            {String(d.settings?.password || "").trim() && <div className="field"><label>{tx("Gallery password")}</label>
              <div className="gs-pw"><b>{String(d.settings.password).trim()}</b><button type="button" className="btn btn-ghost btn-sm" onClick={() => copyPw(String(d.settings.password).trim())}><Icon name="copy" />{tx("Copy")}</button></div>
              <span className="help">{tx("Visitors need this to open the gallery. Share it with the link if you send it yourself.")}</span></div>}
            {newOnes > 0 && <label className="check"><input type="checkbox" checked={sending.save} onChange={(e) => setSending({ ...sending, save: e.target.checked })} />{txn(newOnes, "Save the {n} new person to my clients", "Save the {n} new people to my clients")}</label>}
            <div className="field"><label>{tx("What can they do?")}</label>
              <div className="seg" role="group" aria-label={tx("What can they do?")}>
                <button type="button" aria-pressed={!d.settings.download.on} onClick={() => setDl("on", false)}>{tx("Pick favourites only")}</button>
                <button type="button" aria-pressed={!!d.settings.download.on} onClick={() => setDl("on", true)}>{tx("Pick and download")}</button>
              </div>
              <span className="help">{d.settings.download.on ? tx("They can download one by one or everything as a zip, with the original file names.") + (d.settings.download.pin_on ? " " + tx("Download PIN: {pin}", { pin: d.settings.download.pin }) : "") : tx("They can view, heart their picks and leave notes. No downloads, ideal for selecting photos to edit.")}</span></div>
            <p className="sub" style={{ fontSize: 13 }}>{published ? tx("They get a branded email with their own link, so you'll see when they open it.") : tx("The gallery will be published, then they get a branded email with their own link.")}{d.settings?.password || d.settings.download.pin_on ? " " + tx("Next you'll see the email and choose whether the password or PIN goes in it.") : ""}</p>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-ghost" onClick={copyLink}><Icon name="link" />{tx("Copy link to share")}</button>
              <button className="btn btn-primary"><Icon name="eye" />{tx("Preview email")}</button>
            </div>
            </>}
          </form>); })()}
        </div>
      )}

      {dupes && (
        <div className="scrim modal-wrap" style={{ zIndex: 60 }} onMouseDown={(e) => e.target === e.currentTarget && setDupes(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={tx("Some files are already here")}>
            <h2 className="h-m">{txn(dupes.names.length, "{n} file is already in this gallery", "{n} files are already in this gallery")}</h2>
            <p className="ge-pick-names">{dupes.names.slice(0, 30).join(", ")}{dupes.names.length > 30 ? "…" : ""}</p>
            <p className="sub" style={{ fontSize: 13 }}>{tx("Files are matched by name, so your client's picks always line up with the files on your computer.")}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-ghost" onClick={() => setDupes(null)}>{tx("Cancel")}</button>
              <button type="button" className="btn btn-secondary" onClick={() => { const f = dupes.files; setDupes(null); upload(f, true); }}>{tx("Upload anyway")}</button>
              <button type="button" className="btn btn-primary" disabled={dupes.names.length === dupes.files.length} onClick={() => { const skip = new Set(dupes.names.map((n) => n.toLowerCase())); const f = dupes.files.filter((x) => !skip.has(x.name.toLowerCase())); setDupes(null); upload(f, true); }}>{tx("Skip them, upload the rest")}</button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div className="ge-full" role="dialog" aria-modal="true" aria-label={tx("Gallery preview")}>
          <div className="ge-full-bar"><b>{tx("Preview")}</b><span className="sub">{tx("This is what your client sees.")}</span><span className="spacer" />
            <div className="ge-devices inline">{["desktop", "phone"].map((v) => <button key={v} type="button" aria-pressed={device === v} onClick={() => setDevice(v)}>{tx(v === "desktop" ? "Desktop" : "Phone")}</button>)}</div>
            <button type="button" className="x" onClick={() => setPreview(false)} aria-label={tx("Close preview")}><Icon name="x" /></button></div>
          <div className="ge-full-body"><GalleryPreview d={d} photos={photos} studioName={studio.name} device={device} /></div>
        </div>
      )}
    </div>
  );
}
