// HQ › Spotlight: write and publish Creative of the week, featured projects and stories.
// Published posts show at /spotlight for everyone, signed in or not.
import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import Icon from "./Icon";
import { SmileMark } from "./Celebrate";
import { date } from "./util";
import RichText from "./RichText";
import { api } from "./api";
import { cleanHtml, isHtml, legacyToHtml } from "../lib/richtext";

const KINDS = [["creative_of_week", "Creative of the week"], ["feature", "Featured project"], ["story", "Story"]];
const KIND = Object.fromEntries(KINDS);
const ROLES = ["Photographer", "Videographer", "Makeup artist", "Content creator", "Designer", "Stylist", "Creative director"];
const BLANK = { slug: "", kind: "feature", title: "", dek: "", person_name: "", person_role: "Photographer", location: "", instagram: "", website: "", cover_path: null, photos: [], body: "", published: false };
const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "post";
const url = (path) => (!path ? "" : /^https?:|^\//.test(path) ? path : supabase.storage.from("spotlight").getPublicUrl(path).data.publicUrl);
// Story pictures must be ones uploaded here (the public "spotlight" folder)
const IMG_BASE = supabase.storage.from("spotlight").getPublicUrl("x").data.publicUrl.slice(0, -1);
export const imgOk = (src) => src.startsWith(IMG_BASE) || /^\.\.\/landing\/img\//.test(src);
const APP = location.port === "5175" ? "http://localhost:5173" : "";

// The post's web address, e.g. /spotlight/light-gold-and-evore (filled in from the title until you change it)
function SlugField({ f, setF, setSlugTouched }) {
  return (
    <div className="field"><label htmlFor="sp-s">Web address</label>
      <input id="sp-s" className="a-input" value={f.slug} onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") }); }} />
      <small className="sub">/spotlight/{slugify(f.slug || f.title)}</small></div>
  );
}

// Shared links need a small picture: WhatsApp skips big ones. HQ makes a 1200x630 JPG from each published cover, once.
const shareName = (cover) => `share/${cover.split("/").pop().replace(/\.[a-z]+$/i, "").slice(-90)}.jpg`;
async function sharePicture(p) {
  const img = new Image(); img.crossOrigin = "anonymous"; img.src = url(p.cover_path); await img.decode();
  const c = document.createElement("canvas"); c.width = 1200; c.height = 630;
  const k = Math.max(1200 / img.width, 630 / img.height), w = img.width * k, h = img.height * k;
  c.getContext("2d").drawImage(img, (1200 - w) / 2, (630 - h) / 2, w, h);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82)), path = shareName(p.cover_path);
  const { error } = await supabase.storage.from("spotlight").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error && !/exists|duplicate/i.test(error.message || "")) throw error; // already made: just use it
  const { error: e2 } = await supabase.from("spotlights").update({ share_path: path }).eq("id", p.id);
  if (e2) throw e2;
}

const FROM = { facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", google: "Google", linkedin: "LinkedIn", x: "X", email: "Email", spotlight: "Another Spotlight post", jovita: "Jovita's website or app", direct: "Straight to the page", other: "Other sites" };
const NONE = { opened: 0, half: 0, finished: 0, seconds: 0, clicked: 0, sources: {} };
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "0%");
const time = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
const SPAN = { 7: "the last 7 days", 30: "the last 30 days", 365: "the last year" };
const kpi = (label, value, foot, hero) => <div className={`card kpi${hero ? " hero" : ""}`}><span className="kpi-label">{label}</span><span className="kpi-value">{value}</span><div className="kpi-foot">{foot}</div></div>;
const Cards = ({ r }) => (
  <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
    {kpi("Opened", r.opened, r.opened === 1 ? "time" : "times")}
    {kpi("Got halfway", pct(r.half, r.opened), `${r.half} of ${r.opened}`)}
    {kpi("Read to the end", pct(r.finished, r.opened), `${r.finished} of ${r.opened}`, true)}
    {kpi("Reading time", time(r.seconds), "on average")}
    {kpi("Went on to Jovita", r.clicked, `${pct(r.clicked, r.opened)} of readers`)}
  </div>
);
const Days = ({ days, setDays }) => <div className="row" style={{ gap: 6 }}>{[[7, "7 days"], [30, "30 days"], [365, "1 year"]].map(([d, l]) => <button key={d} type="button" aria-pressed={days === d} className={`a-btn a-btn-sm ${days === d ? "a-btn-primary" : "a-btn-ghost"}`} onClick={() => setDays(d)}>{l}</button>)}</div>;

function Readers({ p, r, days, setDays, onBack }) {
  const [copied, setCopied] = useState("");
  const from = Object.entries(r.sources || {}).sort((a, b) => b[1] - a[1]);
  const copy = async (k) => { try { await navigator.clipboard.writeText(`https://app.getjovita.com/spotlight/${p.slug}${k ? `?from=${k}` : ""}`); setCopied(k); setTimeout(() => setCopied(""), 2000); } catch { /* not allowed */ } };
  return (
    <>
      <div className="page-head"><div><button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={onBack} style={{ marginBottom: 14 }}>← All posts</button><h1 className="h-l">{p.title}</h1><p className="sub">Readers in {SPAN[days]}</p></div><Days days={days} setDays={setDays} /></div>
      <Cards r={r} />
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", alignItems: "start" }}>
        <section className="card"><h2 className="h-m" style={{ marginBottom: 12 }}>Where they came from</h2>
          {from.length ? <ul className="offer-list" style={{ marginTop: 0 }}>{from.map(([k, n]) => <li key={k}><b style={{ flex: 1 }}>{FROM[k] || k}</b><span className="sub" style={{ flex: "none" }}>{n} · {pct(n, r.opened)}</span></li>)}</ul> : <div className="empty"><b>No readers yet</b><span>They show here as soon as someone opens it.</span></div>}</section>
        <section className="card"><h2 className="h-m">Share it</h2><p className="sub" style={{ margin: "4px 0 14px" }}>Use the matching link, so you can see which one brings readers.</p>
          <div className="row" style={{ gap: 8 }}>{["facebook", "whatsapp", "instagram", "linkedin"].map((k) => <button key={k} type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => copy(k)}>{copied === k ? "Copied" : `Copy for ${FROM[k]}`}</button>)}</div></section>
      </div>
      <p className="sub" style={{ fontSize: 13 }}>“Read to the end” means they reached the end and stayed long enough to have read it. Nobody's name is saved, and your own visits aren't counted while you're signed in as an admin.</p>
    </>
  );
}

export default function Spotlight() {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const [days, setDays] = useState(30);
  const [reads, setReads] = useState(null); // null until update 55 has run
  const [seen, setSeen] = useState(null);
  const made = useRef(false);
  useEffect(() => { api.spotlightReads(days).then((x) => setReads(x && !Array.isArray(x) ? x : {})).catch(() => setReads(null)); }, [days, seen]);
  useEffect(() => {
    if (made.current || !list) return;
    const due = list.filter((p) => p.published && p.cover_path && !/^https?:|^\//.test(p.cover_path) && "share_path" in p && p.share_path !== shareName(p.cover_path));
    if (!due.length) return;
    made.current = true;
    (async () => { for (const p of due) await sharePicture(p).catch(() => {}); made.current = false; })();
  }, [list]);
  const [err, setErr] = useState("");
  const load = () => supabase.from("spotlights").select("*").order("created_at", { ascending: false })
    .then(({ data, error }) => { if (error) throw error; setList(data || []); })
    .catch((e) => { setList([]); setErr(/spotlights/.test(e.message) ? "Run the latest Jovita update in Supabase to use Spotlight." : e.message); });
  useEffect(() => { load(); }, []);

  if (edit) return <Editor post={edit} onClose={() => { setEdit(null); load(); }} />;
  const of = (p) => ({ ...NONE, ...(reads?.[p.id] || {}) });
  if (seen) return <Readers p={seen} r={of(seen)} days={days} setDays={setDays} onBack={() => setSeen(null)} />;
  const all = (list || []).map(of).reduce((a, r) => ({ opened: a.opened + r.opened, half: a.half + r.half, finished: a.finished + r.finished, clicked: a.clicked + r.clicked, seconds: a.seconds + r.seconds * r.opened }), { ...NONE });
  all.seconds = all.opened ? Math.round(all.seconds / all.opened) : 0;
  return (
    <>
      <div className="page-head">
        <div><p className="eyebrow">Spotlight</p><h1 className="h-l" style={{ marginTop: 6 }}>Celebrate creatives</h1>
          <p className="sub">Creative of the week, featured projects and stories. Published posts show on the Spotlight page for everyone, signed in or not.</p></div>
        <div className="row" style={{ gap: 10 }}>
          <a className="a-btn a-btn-ghost" href={`${APP}/spotlight`} target="_blank" rel="noreferrer"><Icon name="globe" />View Spotlight</a>
          <button type="button" className="a-btn a-btn-gold" onClick={() => setEdit({ ...BLANK })}><Icon name="plus" />New post</button>
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      {reads && <><div className="card-head" style={{ marginBottom: 0 }}><h2 className="h-m">Readers, {SPAN[days]}</h2><Days days={days} setDays={setDays} /></div><Cards r={all} /></>}
      <section className="card table-card">
        {list === null ? <div className="loading" style={{ minHeight: 200 }}>Loading…</div> : list.length ? (
          <div className="tscroll"><table className="t sp-table"><thead><tr><th>Post</th><th>Type</th><th>Status</th><th>Date</th>{reads && <><th className="r">Opened</th><th className="r">Finished</th></>}<th /></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.id} onClick={() => setEdit(p)} style={{ cursor: "pointer" }}>
                <td style={reads ? { whiteSpace: "normal", minWidth: 220 } : undefined}><div className="sp-row"><span className="sp-thumb" style={{ backgroundImage: p.cover_path ? `url("${url(p.cover_path)}")` : undefined }} /><div><b>{p.title}</b><small className="sub">{[p.person_name, p.person_role, p.location].filter(Boolean).join(" · ")}</small></div></div></td>
                <td>{p.kind === "creative_of_week" ? <span className="pill p-pro">Creative of the week</span> : KIND[p.kind]}</td>
                <td><span className={`pill ${p.published ? "p-good" : ""}`}>{p.published ? "Published" : "Draft"}</span></td>
                <td>{date(p.published_at || p.created_at)}</td>
                {reads && <><td className="r">{p.published ? of(p).opened : "—"}</td><td className="r">{p.published ? pct(of(p).finished, of(p).opened) : "—"}</td></>}
                <td className="r"><span className="row" style={{ gap: 6, flexWrap: "nowrap", justifyContent: "flex-end" }}>{reads && p.published && <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={(e) => { e.stopPropagation(); setSeen(p); window.scrollTo(0, 0); }}>Readers</button>}<button type="button" className="a-btn a-btn-sm a-btn-ghost">Edit</button></span></td>
              </tr>
            ))}</tbody></table></div>
        ) : <div className="empty"><SmileMark size={44} /><b>No posts yet</b><span>Start with a Creative of the week: one creative, their best project, a few words in their voice.</span></div>}
      </section>
    </>
  );
}

function Editor({ post, onClose }) {
  const [f, setF] = useState(post);
  const [slugTouched, setSlugTouched] = useState(!!post.id);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [sure, setSure] = useState(false);
  const [prog, setProg] = useState(null); // { done, total } while their work uploads
  const [over, setOver] = useState(false);
  const files = useRef(null);
  const coverIn = useRef(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value, ...(k === "title" && !slugTouched ? { slug: slugify(e.target.value) } : {}) }));

  const upload = async (list, track) => {
    const folder = f.slug || slugify(f.title) || "post";
    const out = [];
    let done = 0;
    for (const file of list) {
      if (track) setProg({ done: done++, total: list.length });
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setErr(`${file.name}: use JPG, PNG or WebP.`); continue; }
      if (file.size > 15 * 1024 * 1024) { setErr(`${file.name} is over 15 MB.`); continue; }
      const path = `${folder}/${Date.now()}-${file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-")}`;
      const { error } = await supabase.storage.from("spotlight").upload(path, file, { contentType: file.type, upsert: false });
      if (error) { setErr(error.message); continue; }
      out.push(path);
    }
    return out;
  };
  // Their work: pick or drop several photos at once, in file-name order
  const addWork = async (fileList) => {
    const picked = [...fileList].filter((x) => x.type.startsWith("image/")).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!picked.length) return;
    setBusy("Uploading their work…"); setErr("");
    const paths = await upload(picked, true);
    setF((x) => ({ ...x, photos: [...x.photos, ...paths.map((path) => ({ path, caption: "" }))], cover_path: x.cover_path || paths[0] || null }));
    setProg(null); setBusy("");
  };
  const addPhotos = (e) => { const l = [...e.target.files]; e.target.value = ""; addWork(l); };
  const setCover = async (e) => {
    const picked = [...e.target.files]; e.target.value = ""; if (!picked.length) return;
    setBusy("Uploading cover…"); const [path] = await upload(picked); if (path) setF((x) => ({ ...x, cover_path: path })); setBusy("");
  };
  const move = (i, d) => setF((x) => { const p = [...x.photos]; const j = i + d; if (j < 0 || j >= p.length) return x; [p[i], p[j]] = [p[j], p[i]]; return { ...x, photos: p }; });

  const save = async (publish) => {
    setErr("");
    if (!f.title.trim()) return setErr("Give the post a title.");
    if (f.kind === "creative_of_week" && !f.person_name.trim()) return setErr("Creative of the week needs the creative's name.");
    const slug = slugify(f.slug || f.title);
    const body = cleanHtml(isHtml(f.body) ? f.body : legacyToHtml(f.body), imgOk);
    if (body.length > 200000) return setErr("The story is too long. Shorten it a little.");
    const row = { ...f, body, slug, published: publish ?? f.published, photos: f.photos };
    delete row.id; delete row.created_at; delete row.updated_at; delete row.published_at;
    setBusy("Saving…");
    const q = f.id ? supabase.from("spotlights").update(row).eq("id", f.id).select().single() : supabase.from("spotlights").insert(row).select().single();
    const { data, error } = await q;
    setBusy("");
    if (error) return setErr(/body_check/i.test(error.message) ? "This story is longer than the old limit. Run update 35 in Supabase (supabase/RUN-UPDATE-35.sql), then save again." : /duplicate|unique/i.test(error.message) ? "Another post already uses that web address. Change the web address." : error.message);
    setF(data || { ...f, ...row });
    if (publish !== undefined) onClose();
  };
  const remove = async () => {
    if (!sure) return setSure(true);
    setBusy("Deleting…"); const { error } = await supabase.from("spotlights").delete().eq("id", f.id); setBusy("");
    if (error) return setErr(error.message);
    onClose();
  };

  return (
    <>
      <div className="page-head">
        <div><button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={onClose}>← All posts</button>
          <h1 className="h-l" style={{ marginTop: 10 }}>{f.id ? "Edit post" : "New post"}</h1></div>
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          {busy && <span className="sub">{busy}</span>}
          {f.id && f.published && <a className="a-btn a-btn-ghost" href={`${APP}/spotlight/${f.slug}`} target="_blank" rel="noreferrer"><Icon name="globe" />View live</a>}
          <button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => save()}>Save draft</button>
          {f.published ? <button type="button" className="a-btn a-btn-ghost" disabled={!!busy} onClick={() => save(false)}>Unpublish</button>
            : <button type="button" className="a-btn a-btn-gold" disabled={!!busy} onClick={() => save(true)}>Publish</button>}
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="sp-edit">
        <section className="card sp-fields">
          <div className="field"><label>Type</label><div className="seg" role="group">{KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{l}</button>)}</div></div>
          <div className="field"><label htmlFor="sp-t">Title</label><input id="sp-t" className="a-input" value={f.title} onChange={set("title")} maxLength={140} placeholder="Light, gold and a perfume called Evore" /></div>
          <div className="field"><label htmlFor="sp-d">The line under the title</label><input id="sp-d" className="a-input" value={f.dek} onChange={set("dek")} maxLength={300} placeholder="One sentence that makes people want to read" /></div>
          {/* Each type has its own form. Creative of the week is about a person; a featured project is about work and who made it;
              a story is an article, so it only needs a title, the line under it and the story itself. */}
          {f.kind === "creative_of_week" && <>
            <p className="eyebrow" style={{ margin: "6px 0 0" }}>About the creative</p>
            <div className="sp-two">
              <div className="field"><label htmlFor="sp-n">Creative's name *</label><input id="sp-n" className="a-input" value={f.person_name} onChange={set("person_name")} placeholder="Amara Okafor" /></div>
              <div className="field"><label htmlFor="sp-r">What they do</label><input id="sp-r" className="a-input" list="sp-roles" value={f.person_role} onChange={set("person_role")} /><datalist id="sp-roles">{ROLES.map((r) => <option key={r} value={r} />)}</datalist></div>
              <div className="field"><label htmlFor="sp-l">Where they're based</label><input id="sp-l" className="a-input" value={f.location} onChange={set("location")} placeholder="Lagos, Nigeria" /></div>
              <div className="field"><label htmlFor="sp-i">Instagram</label><input id="sp-i" className="a-input" value={f.instagram} onChange={set("instagram")} placeholder="@handle" /></div>
              <div className="field"><label htmlFor="sp-w">Website</label><input id="sp-w" className="a-input" value={f.website} onChange={set("website")} placeholder="theirsite.com" /></div>
              <SlugField f={f} setF={setF} setSlugTouched={setSlugTouched} />
            </div>
          </>}
          {f.kind === "feature" && <>
            <p className="eyebrow" style={{ margin: "6px 0 0" }}>Who made it</p>
            <div className="sp-two">
              <div className="field"><label htmlFor="sp-n">Creative or studio</label><input id="sp-n" className="a-input" value={f.person_name} onChange={set("person_name")} placeholder="Kwame Mensah" /></div>
              <div className="field"><label htmlFor="sp-r">What they do</label><input id="sp-r" className="a-input" list="sp-roles" value={f.person_role} onChange={set("person_role")} /><datalist id="sp-roles">{ROLES.map((r) => <option key={r} value={r} />)}</datalist></div>
              <div className="field"><label htmlFor="sp-l">Where it was shot</label><input id="sp-l" className="a-input" value={f.location} onChange={set("location")} placeholder="Accra, Ghana" /></div>
              <div className="field"><label htmlFor="sp-i">Instagram</label><input id="sp-i" className="a-input" value={f.instagram} onChange={set("instagram")} placeholder="@handle" /></div>
              <div className="field"><label htmlFor="sp-w">Website</label><input id="sp-w" className="a-input" value={f.website} onChange={set("website")} placeholder="theirsite.com" /></div>
              <SlugField f={f} setF={setF} setSlugTouched={setSlugTouched} />
            </div>
          </>}
          {f.kind === "story" && <div className="sp-two"><SlugField f={f} setF={setF} setSlugTouched={setSlugTouched} /></div>}
          <div className="field"><label>Story</label>
            <RichText value={f.body} imgOk={imgOk} onChange={(html) => setF((x) => ({ ...x, body: html }))}
              upload={async (list) => (await upload(list)).map((path) => url(path))} /></div>
        </section>
        <section className="card sp-media">
          <div className="card-head"><h2 className="h-m">Cover</h2><button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => coverIn.current?.click()}><Icon name="image" />{f.cover_path ? "Change" : "Add cover"}</button></div>
          <input ref={coverIn} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={setCover} />
          <div className="sp-cover-prev" style={{ backgroundImage: f.cover_path ? `url("${url(f.cover_path)}")` : undefined }}>{!f.cover_path && <span>No cover yet. The first photo you add becomes the cover.</span>}</div>
          {f.kind !== "story" && <>
          <div className="card-head" style={{ marginTop: 22, flexWrap: "nowrap", alignItems: "flex-start" }}><div style={{ flex: 1, minWidth: 0 }}><h2 className="h-m">{f.kind === "feature" ? "Project photos" : "Their work"} <span className="sub">({f.photos.length})</span></h2><small className="sub">Shown as a gallery on the post. Ask the creative first, and credit them.</small></div>
            <button type="button" className="a-btn a-btn-sm a-btn-gold" onClick={() => files.current?.click()} disabled={!!prog}><Icon name="plus" />Add work</button></div>
          <input ref={files} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={addPhotos} />
          <button type="button" className={`sp-drop ${over ? "over" : ""}`} disabled={!!prog} onClick={() => files.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); addWork(e.dataTransfer.files); }}>
            {prog ? <><b>Uploading {Math.min(prog.done + 1, prog.total)} of {prog.total}…</b><span className="sp-bar-track"><i style={{ width: `${Math.round((prog.done / prog.total) * 100)}%` }} /></span></>
              : <><Icon name="image" /><b>Drop their photos here, or click to choose</b><span>Pick as many as you like. JPG, PNG or WebP, up to 15 MB each.</span></>}
          </button>
          <div className="sp-photo-list">{f.photos.map((ph, i) => (
            <div key={ph.path} className="sp-ph">
              <span className="sp-ph-img" style={{ backgroundImage: `url("${url(ph.path)}")` }} />
              <div className="sp-ph-body">
                <input className="a-input" value={ph.caption} placeholder="Caption (optional)" onChange={(e) => setF((x) => ({ ...x, photos: x.photos.map((p, j) => (j === i ? { ...p, caption: e.target.value } : p)) }))} />
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                  <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => move(i, 1)} disabled={i === f.photos.length - 1} aria-label="Move down">↓</button>
                  <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setF((x) => ({ ...x, cover_path: ph.path }))} disabled={f.cover_path === ph.path}>{f.cover_path === ph.path ? "Cover" : "Use as cover"}</button>
                  <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setF((x) => ({ ...x, photos: x.photos.filter((_, j) => j !== i) }))}>Remove</button>
                </div>
              </div>
            </div>
          ))}</div>
          </>}
          {f.id && <div style={{ marginTop: 24, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
            <button type="button" className="a-btn a-btn-sm a-btn-danger" onClick={remove} disabled={!!busy}>{sure ? "Yes, delete this post for good" : "Delete post"}</button>
            {sure && <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setSure(false)} style={{ marginLeft: 8 }}>Keep it</button>}
          </div>}
        </section>
      </div>
    </>
  );
}
