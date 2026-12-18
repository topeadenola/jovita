// Shoot checklists (updates 43 and 44).
//   ChecklistCard    on the dashboard: every checklist (each with its own title, e.g. "TOE Event"), "New checklist", the
//                    studio's template (add, rename, reorder, delete), Jo's reminders on or off, and "Add to N upcoming
//                    shoots" for booked projects that don't have one.
//   ChecklistModal   one checklist: its title, the project it's attached to (or none, with its own date), ticks,
//                    "5 of 8 done", items added or removed for it only, PDF, delete.
//   ProjectChecklist in the project drawer: the checklists attached to this project, plus "New checklist" and
//                    "Attach a checklist" (one made on its own).
//   ChecklistNudge   on the dashboard: Jo's banner for a checklist due today or tomorrow with items still unticked.
// Changes to one checklist never change the template. The emails (6 pm the day before, 7 am on the day) come from the
// shoot-checklist-reminders function.
import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { useUi } from "./Shell";
import Icon from "./Icon";
import Jo from "./Jo";
import { CloseBtn, Modal, Toggle, useToast } from "./ui";
import { logoUrl } from "./StudioLogo";
import { first, fday } from "../lib/format";
import { tx, txn } from "../lib/i18n";
import {
  MAX_ITEMS, MAX_TEMPLATE, MAX_TEXT, addItem, browserTz, checklistDay, checklistTitle, cleanText, dueShoots, fromTemplate,
  missingChecklists, moveItem, progress, removeItem, renameItem, sortChecklists, templateOf, toggleItem,
} from "../lib/checklist";

const NEED_SQL = "Shoot checklists need updates 43 and 44. Run them in Supabase first.";
const nice = (e) => (/shoot_checklist|checklist_|shoot_date|title|schema cache|does not exist/i.test(e?.message || "") ? tx(NEED_SQL) : e?.message || String(e));
const ready = (studio) => Array.isArray(studio?.shoot_checklist); // update 43 has been run
const MAX_TITLE = 120;

// The PDF carries the studio's own logo (paid plans, as on call sheets) and name, no Jovita
async function downloadPdf({ studio, items, title, project, client, day, location }, toast) {
  try {
    const { checklistPdf } = await import("../lib/checklistPdf");
    const paid = studio.plan !== "free" && studio.logo_path;
    const shoot = title || project ? { title: title || project?.title || "", client: client || "", day: day || "", location: location || "" } : null;
    await checklistPdf({ items, studio, shoot, logoPath: paid ? studio.logo_path : null, logoUrl: paid ? logoUrl(studio.logo_path) : "" });
  } catch (e) { toast(e.message || tx("Couldn't make the PDF")); }
}
const firstBooking = (bookings, pid) => bookings.filter((x) => x.project_id === pid).sort((x, y) => (x.starts_at > y.starts_at ? 1 : -1))[0];
// "Ade · Wedding" for a project in a list
const projectLabel = (p, client) => `${first(client(p.client_id).name)} · ${p.title}`;

// ---------------------------------------------------------------- one checklist's ticks, extra items and PDF
function ChecklistBody({ c }) {
  const { studio, projects = [], bookings = [], client, reload } = useData();
  const toast = useToast();
  const [items, setItems] = useState(Array.isArray(c.items) ? c.items : []);
  const [text, setText] = useState("");
  const [pdf, setPdf] = useState(false);
  useEffect(() => { setItems(Array.isArray(c.items) ? c.items : []); }, [c.id, c.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (next) => {
    const before = items;
    setItems(next);
    const { error } = await supabase.from("shoot_checklists").update({ items: next }).eq("id", c.id);
    if (error) { setItems(before); toast(nice(error)); } else reload();
  };
  const pr = progress(items);
  const p = c.project_id ? projects.find((x) => x.id === c.project_id) : null;
  return (
    <div className="ck-body">
      <div className="ck-prog">
        <div className="ck-bar" role="progressbar" aria-valuemin={0} aria-valuemax={pr.total} aria-valuenow={pr.done} aria-label={tx("Checklist progress")}><span style={{ width: pr.pct + "%" }} /></div>
        <span className={`pill ${pr.total && !pr.open ? "p-success" : "p-neutral"}`}>{tx("{a} of {b} done", { a: pr.done, b: pr.total })}</span>
      </div>
      <ul className="ck-items">
        {items.map((x) => (
          <li key={x.id} className={x.done ? "done" : ""}>
            <label className="check"><input type="checkbox" checked={!!x.done} onChange={() => save(toggleItem(items, x.id))} />{x.text}</label>
            <button type="button" className="ck-icon ck-del" onClick={() => save(removeItem(items, x.id))} aria-label={tx("Remove \"{t}\" from this checklist", { t: x.text })}><Icon name="x" /></button>
          </li>))}
      </ul>
      {!items.length && <p className="sub" style={{ fontSize: 14 }}>{tx("Nothing on this list yet.")}</p>}
      <form className="ck-add" onSubmit={(e) => { e.preventDefault(); if (!cleanText(text)) return; if (items.length >= MAX_ITEMS) return toast(tx("That's the most a checklist can hold.")); save(addItem(items, text, { done: false })); setText(""); }}>
        <label className="ck-sr" htmlFor={`ck-add-${c.id}`}>{tx("Add an item to this checklist")}</label>
        <input id={`ck-add-${c.id}`} value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)} placeholder={tx("Add something to this list only")} />
        <button className="btn btn-ghost btn-sm" disabled={!cleanText(text)}><Icon name="plus" />{tx("Add")}</button>
      </form>
      <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-start" }} disabled={pdf} onClick={async () => {
        setPdf(true);
        const b = p ? firstBooking(bookings, p.id) : null;
        await downloadPdf({ studio, items, title: checklistTitle(c, projects), project: p, client: p ? client(p.client_id).name : "", day: checklistDay(c, projects, bookings) || b?.starts_at || "", location: b?.location || "" }, toast);
        setPdf(false);
      }}><Icon name="download" />{pdf ? tx("Making the PDF…") : tx("Download PDF")}</button>
    </div>
  );
}

// ---------------------------------------------------------------- one checklist, in a window
export function ChecklistModal({ id, onClose }) {
  const { projects = [], bookings = [], shoot_checklists: checklists = [], client, reload } = useData();
  const toast = useToast();
  const c = checklists.find((x) => x.id === id);
  const [title, setTitle] = useState(c?.title || "");
  const [sure, setSure] = useState(false);
  useEffect(() => { if (c) setTitle(c.title || ""); }, [c?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!c) return null;
  const patch = async (v, msg) => {
    const { error } = await supabase.from("shoot_checklists").update(v).eq("id", c.id);
    if (error) toast(nice(error)); else { if (msg) toast(msg, true); reload(); }
  };
  const saveTitle = () => { const t = cleanText(title).slice(0, MAX_TITLE); if (t !== (c.title || "")) patch({ title: t }); };
  const p = c.project_id ? projects.find((x) => x.id === c.project_id) : null;
  const options = projects.filter((x) => x.stage !== "delivered" || x.id === c.project_id);
  const day = checklistDay(c, projects, bookings);
  const del = async () => {
    const { error } = await supabase.from("shoot_checklists").delete().eq("id", c.id);
    if (error) return toast(nice(error));
    toast(tx("Checklist deleted"), true); onClose(); reload();
  };
  return (
    <Modal label={checklistTitle(c, projects) || tx("Checklist")} onClose={onClose}>
      <div className="ck-modal">
        <div className="ck-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <p className="eyebrow">{tx("Shoot checklist")}</p>
            <label className="ck-sr" htmlFor="ck-title">{tx("Checklist title")}</label>
            <input id="ck-title" className="ck-title" value={title} maxLength={MAX_TITLE} placeholder={tx("Give it a title, e.g. TOE Event")}
              onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
          </div>
          <CloseBtn onClick={onClose} />
        </div>
        <div className="form-grid">
          <div className="field"><label htmlFor="ck-proj">{tx("Attached to")}</label>
            <select id="ck-proj" value={c.project_id || ""} onChange={(e) => patch({ project_id: e.target.value || null }, e.target.value ? tx("Attached to the project") : tx("Detached. It's on its own now."))}>
              <option value="">{tx("No project (on its own)")}</option>
              {options.map((x) => <option key={x.id} value={x.id}>{projectLabel(x, client)}</option>)}
            </select>
            <span className="help">{p ? tx("Uses the project's shoot date for Jo's reminders.") : tx("Attach it to a project any time.")}</span></div>
          {p
            ? <div className="field"><span className="ck-label">{tx("Shoot date")}</span><b style={{ paddingTop: 8 }}>{day ? fday(day) : tx("Date to be set")}</b></div>
            : <div className="field"><label htmlFor="ck-date">{tx("Shoot date")}</label>
                <input id="ck-date" type="date" value={c.shoot_date || ""} onChange={(e) => patch({ shoot_date: e.target.value || null })} />
                <span className="help">{tx("Jo reminds you the evening before.")}</span></div>}
        </div>
        <ChecklistBody c={c} />
        {sure
          ? <div className="ck-sure" role="alert"><span>{tx("Delete this checklist? This can't be undone.")}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSure(false)}>{tx("Keep it")}</button>
              <button type="button" className="btn btn-sm btn-danger" onClick={del}><Icon name="trash" />{tx("Delete")}</button></div>
          : <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start", color: "var(--danger)" }} onClick={() => setSure(true)}><Icon name="trash" />{tx("Delete checklist")}</button>}
      </div>
    </Modal>
  );
}

// Make a checklist from the template, titled, optionally attached to a project
async function createChecklist({ studio, title, projectId, shootDate }) {
  const { data, error } = await supabase.from("shoot_checklists")
    .insert({ studio_id: studio.id, project_id: projectId || null, title: cleanText(title).slice(0, MAX_TITLE), shoot_date: projectId ? null : shootDate || null, items: fromTemplate(templateOf(studio)) })
    .select("id").single();
  if (error) throw error;
  return data.id;
}

// ---------------------------------------------------------------- the dashboard card
export function ChecklistCard() {
  const { studio, updateStudio, projects = [], bookings = [], shoot_checklists: checklists = [], client, reload } = useData();
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(null); // checklist id
  const [newTitle, setNewTitle] = useState("");
  const [all, setAll] = useState(false);
  const [tpl, setTpl] = useState(false); // template editor open
  // Jo's emails go out at the photographer's own 6 pm and 7 am: keep the studio's time zone in step with this device
  useEffect(() => {
    const tz = browserTz();
    if (ready(studio) && tz && studio.checklist_tz !== tz) updateStudio({ checklist_tz: tz }).catch(() => {});
  }, [studio?.checklist_tz]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (e) => {
    e.preventDefault();
    if (!cleanText(newTitle)) return toast(tx("Give the checklist a title, e.g. TOE Event."));
    if (!ready(studio)) return toast(tx(NEED_SQL));
    setBusy("new");
    try { const id = await createChecklist({ studio, title: newTitle }); setNewTitle(""); await reload(); setOpen(id); }
    catch (err) { toast(nice(err)); }
    setBusy("");
  };
  const missing = missingChecklists({ projects, checklists, bookings });
  const addAll = async () => {
    setBusy("all");
    const t = templateOf(studio);
    const rows = missing.map((p) => ({ studio_id: studio.id, project_id: p.id, title: p.title.slice(0, MAX_TITLE), items: fromTemplate(t) }));
    const { error } = await supabase.from("shoot_checklists").insert(rows);
    setBusy("");
    if (error) return toast(nice(error));
    toast(txn(rows.length, "Checklist added to {n} shoot", "Checklist added to {n} shoots"), true);
    reload();
  };
  const remindersOn = studio.checklist_reminders !== false;
  const sorted = sortChecklists(checklists, projects, bookings);
  const shown = all ? sorted : sorted.slice(0, 5);

  return (
    <section className="card ck-card" aria-labelledby="ck-h">
      <div className="ck-head">
        <div><h2 id="ck-h" className="h-m">{tx("Shoot checklists")}</h2>
          <p className="sub" style={{ fontSize: 14 }}>{tx("Give each one a title and attach it to a project, or keep it on its own.")}</p></div>
        <Jo mood="think" size={52} />
      </div>
      {shown.length > 0 && <ul className="ck-list">
        {shown.map((c) => {
          const p = c.project_id ? projects.find((x) => x.id === c.project_id) : null;
          const d = checklistDay(c, projects, bookings);
          const pr = progress(c.items);
          return (
            <li key={c.id}>
              <button type="button" className="ck-row" onClick={() => setOpen(c.id)}>
                <span className="ck-row-text"><b>{checklistTitle(c, projects) || tx("Untitled checklist")}</b>
                  <span>{[p ? projectLabel(p, client) : tx("On its own"), d ? fday(d) : ""].filter(Boolean).join(" · ")}</span></span>
                <span className={`pill ${pr.total && !pr.open ? "p-success" : "p-neutral"}`}>{tx("{a} of {b}", { a: pr.done, b: pr.total })}</span>
              </button>
            </li>);
        })}
      </ul>}
      {sorted.length > 5 && <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setAll((v) => !v)}>{all ? tx("Show fewer") : tx("Show all {n}", { n: sorted.length })}</button>}
      <form className="ck-add" onSubmit={create}>
        <label className="ck-sr" htmlFor="ck-new-title">{tx("New checklist title")}</label>
        <input id="ck-new-title" value={newTitle} maxLength={MAX_TITLE} onChange={(e) => setNewTitle(e.target.value)} placeholder={tx("New checklist, e.g. TOE Event")} />
        <button className="btn btn-primary btn-sm" disabled={busy === "new"}><Icon name="plus" />{busy === "new" ? tx("Making…") : tx("New checklist")}</button>
      </form>
      {missing.length > 0 && ready(studio) && (
        <div className="ck-missing">
          <span>{txn(missing.length, "{n} upcoming shoot has no checklist yet.", "{n} upcoming shoots have no checklist yet.")}</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={addAll}>{busy === "all" ? tx("Adding…") : txn(missing.length, "Add to {n} shoot", "Add to all {n}")}</button>
        </div>)}
      <div className="switch">
        <div><b>{tx("Your template")}</b><span>{txn(templateOf(studio).length, "{n} item. Every new checklist starts from it.", "{n} items. Every new checklist starts from it.")}</span></div>
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={tpl} onClick={() => setTpl((v) => !v)}><Icon name="edit" />{tpl ? tx("Done") : tx("Edit template")}</button>
      </div>
      {tpl && <TemplateEditor />}
      <div className="switch">
        <div><b>{tx("Reminders from Jo")}</b><span>{remindersOn ? tx("The evening before a shoot, and the morning of it if anything is still unticked. By email and here on your dashboard.") : tx("Off. Jo won't remind you about unticked items.")}</span></div>
        <Toggle on={remindersOn} label={tx("Reminders from Jo")} onChange={(v) => (ready(studio) ? updateStudio({ checklist_reminders: v }).then(() => toast(v ? tx("Jo will remind you") : tx("Reminders off"), true)).catch((e) => toast(nice(e))) : toast(tx(NEED_SQL)))} />
      </div>
      {open && <ChecklistModal id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

// The studio's template: add, rename, reorder, delete, and a blank PDF to print
function TemplateEditor() {
  const { studio, updateStudio } = useData();
  const toast = useToast();
  const [list, setList] = useState(() => templateOf(studio));
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(null);
  const [pdf, setPdf] = useState(false);
  const saved = useRef(JSON.stringify(templateOf(studio)));
  useEffect(() => { const t = templateOf(studio); if (JSON.stringify(t) !== saved.current) { saved.current = JSON.stringify(t); setList(t); } }, [studio]);
  const save = async (next) => {
    setList(next);
    if (!ready(studio)) return toast(tx(NEED_SQL));
    try { saved.current = JSON.stringify(next); await updateStudio({ shoot_checklist: next.map(({ id, text: t }) => ({ id, text: t })) }); }
    catch (e) { toast(nice(e)); }
  };
  const add = (e) => {
    e.preventDefault();
    if (!cleanText(text)) return;
    if (list.length >= MAX_TEMPLATE) return toast(tx("That's the most a checklist can hold."));
    save(addItem(list, text)); setText("");
  };
  const rename = (id, t) => { setEditing(null); if (!cleanText(t)) return; if (cleanText(t) !== list.find((x) => x.id === id)?.text) save(renameItem(list, id, t)); };
  return (
    <div className="ck-tpl">
      <p className="sub" style={{ fontSize: 13 }}>{tx("Changes here are used for new checklists. Checklists you already made stay as they are.")}</p>
      <ol className="ck-template">
        {list.map((x, i) => (
          <li key={x.id} className="ck-trow">
            {editing === x.id
              ? <input className="ck-rename" defaultValue={x.text} maxLength={MAX_TEXT} autoFocus aria-label={tx("Rename item")}
                  onBlur={(e) => rename(x.id, e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } if (e.key === "Escape") setEditing(null); }} />
              : <button type="button" className="ck-ttext" onClick={() => setEditing(x.id)} title={tx("Rename")}>{x.text}</button>}
            <span className="ck-tools">
              <button type="button" className="ck-icon" disabled={i === 0} onClick={() => save(moveItem(list, x.id, -1))} aria-label={tx("Move \"{t}\" up", { t: x.text })}>↑</button>
              <button type="button" className="ck-icon" disabled={i === list.length - 1} onClick={() => save(moveItem(list, x.id, 1))} aria-label={tx("Move \"{t}\" down", { t: x.text })}>↓</button>
              <button type="button" className="ck-icon" onClick={() => setEditing(x.id)} aria-label={tx("Rename \"{t}\"", { t: x.text })}><Icon name="edit" /></button>
              <button type="button" className="ck-icon ck-del" onClick={() => save(removeItem(list, x.id))} aria-label={tx("Delete \"{t}\"", { t: x.text })}><Icon name="trash" /></button>
            </span>
          </li>))}
      </ol>
      {!list.length && <p className="sub" style={{ fontSize: 14 }}>{tx("Your template is empty. Add the things you always need on a shoot.")}</p>}
      <form className="ck-add" onSubmit={add}>
        <label className="ck-sr" htmlFor="ck-new">{tx("New template item")}</label>
        <input id="ck-new" value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)} placeholder={tx("e.g. Spare camera strap")} />
        <button className="btn btn-secondary btn-sm" disabled={!cleanText(text)}><Icon name="plus" />{tx("Add")}</button>
      </form>
      {list.length > 0 && <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} disabled={pdf} onClick={async () => { setPdf(true); await downloadPdf({ studio, items: list }, toast); setPdf(false); }}><Icon name="download" />{pdf ? tx("Making the PDF…") : tx("Download a blank PDF to print")}</button>}
    </div>
  );
}

// ---------------------------------------------------------------- the checklists on one project, in the drawer
export function ProjectChecklist({ project }) {
  const { studio, shoot_checklists: checklists = [], projects = [], client, reload } = useData();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);
  if (!ready(studio)) return null;
  const mine = checklists.filter((c) => c.project_id === project.id);
  const loose = checklists.filter((c) => !c.project_id);
  const make = async () => {
    setBusy(true);
    try { await createChecklist({ studio, title: project.title, projectId: project.id }); toast(tx("Checklist added"), true); await reload(); }
    catch (e) { toast(nice(e)); }
    setBusy(false);
  };
  const attach = async (id) => {
    if (!id) return;
    const { error } = await supabase.from("shoot_checklists").update({ project_id: project.id, shoot_date: null }).eq("id", id);
    if (error) toast(nice(error)); else { toast(tx("Checklist attached"), true); reload(); }
  };
  const detach = async (c) => {
    const { error } = await supabase.from("shoot_checklists").update({ project_id: null, shoot_date: project.session_date || null }).eq("id", c.id);
    if (error) toast(nice(error)); else { toast(tx("Detached. It's on the dashboard on its own now."), true); reload(); }
  };
  return (
    <section className="card ck-proj" aria-labelledby="ck-proj-h">
      <h3 id="ck-proj-h" className="h-m">{mine.length > 1 ? tx("Shoot checklists") : tx("Shoot checklist")}</h3>
      {!mine.length && <p className="sub" style={{ fontSize: 14 }}>{tx("Tick off batteries, cards and the rest before the day. Starts from your template on the dashboard.")}</p>}
      {mine.map((c) => (
        <div key={c.id} className="ck-attached">
          <div className="ck-head">
            <b className="ck-attached-title">{checklistTitle(c, projects) || tx("Untitled checklist")}</b>
            <span style={{ display: "flex", gap: 4 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(c.id)}><Icon name="edit" />{tx("Edit")}</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => detach(c)}><Icon name="x" />{tx("Detach")}</button>
            </span>
          </div>
          <ChecklistBody c={c} />
        </div>))}
      <div className="ck-proj-act">
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={make}><Icon name="plus" />{busy ? tx("Adding…") : mine.length ? tx("Another checklist") : tx("Add shoot checklist")}</button>
        {loose.length > 0 && <>
          <label className="ck-sr" htmlFor={`ck-attach-${project.id}`}>{tx("Attach a checklist")}</label>
          <select id={`ck-attach-${project.id}`} value="" onChange={(e) => attach(e.target.value)}>
            <option value="">{tx("Attach a checklist…")}</option>
            {loose.map((c) => <option key={c.id} value={c.id}>{c.title || tx("Untitled checklist")}</option>)}
          </select></>}
      </div>
      {mine.length > 0 && <p className="sub" style={{ fontSize: 12 }}>{tx("Changes here are for {who} only. Your template stays the same.", { who: first(client(project.client_id).name) })}</p>}
      {open && <ChecklistModal id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

// ---------------------------------------------------------------- Jo's banner on the dashboard
export function ChecklistNudge() {
  const { studio, projects = [], bookings = [], shoot_checklists: checklists = [], client } = useData();
  const ui = useUi();
  const [open, setOpen] = useState(null);
  if (!ready(studio) || studio.checklist_reminders === false) return null;
  const due = dueShoots({ projects, checklists, bookings });
  if (!due.length) return null;
  const top = due[0];
  const name = top.title || (top.project ? first(client(top.project.client_id).name) : tx("Your shoot"));
  const when = top.days === 0 ? tx("today") : tx("tomorrow");
  const list = top.open.slice(0, 4).map((x) => x.text).join(", ") + (top.open.length > 4 ? ", …" : "");
  return (
    <section className="card ck-nudge" role="status">
      <Jo mood={top.days === 0 ? "hello" : "think"} size={64} />
      <div className="ck-nudge-text">
        <b>{txn(top.open.length, "{name} is {when}. {n} thing still to tick off.", "{name} is {when}. {n} things still to tick off.", { name, when })}</b>
        <span>{list}{due.length > 1 ? ` · ${txn(due.length - 1, "and {n} more checklist", "and {n} more checklists")}` : ""}</span>
        <span className="sub">{fday(top.day)}{top.project ? ` · ${projectLabel(top.project, client)}` : ""}</span>
      </div>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => (top.project && ui?.setOpenProject ? ui.setOpenProject(top.project.id) : setOpen(top.checklist.id))}>{tx("Open checklist")}</button>
      {open && <ChecklistModal id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
