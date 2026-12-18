// Shoot checklist (update 43).
//   ChecklistCard    on the dashboard: the studio's own template (add, rename, reorder, delete), Jo's reminders on or off,
//                    and "Add to N upcoming shoots" for projects booked before checklists existed.
//   ProjectChecklist in the project drawer: this shoot's own copy, with ticks, "5 of 8 done", and items added or removed
//                    for this shoot only (the template never changes from here).
//   ChecklistNudge   on the dashboard: Jo's banner for a shoot today or tomorrow with items still unticked.
// The emails (6 pm the day before, 7 am on the day) come from the shoot-checklist-reminders function.
import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { useUi } from "./Shell";
import Icon from "./Icon";
import Jo from "./Jo";
import { Toggle, useToast } from "./ui";
import { logoUrl } from "./StudioLogo";
import { first, fday } from "../lib/format";
import { tx, txn } from "../lib/i18n";
import {
  MAX_ITEMS, MAX_TEMPLATE, MAX_TEXT, addItem, browserTz, cleanText, dueShoots, fromTemplate, missingChecklists, moveItem,
  progress, removeItem, renameItem, templateOf, toggleItem,
} from "../lib/checklist";

// The PDF carries the studio's own logo (paid plans, as on call sheets) and name
async function downloadPdf(studio, items, shoot, toast) {
  try {
    const { checklistPdf } = await import("../lib/checklistPdf");
    const paid = studio.plan !== "free" && studio.logo_path;
    await checklistPdf({ items, studio, shoot, logoPath: paid ? studio.logo_path : null, logoUrl: paid ? logoUrl(studio.logo_path) : "" });
  } catch (e) { toast(e.message || tx("Couldn't make the PDF")); }
}

const NEED_SQL = "Shoot checklists need update 43. Run supabase/RUN-UPDATE-43.sql in Supabase first.";
const nice = (e) => (/shoot_checklist|checklist_|schema cache|does not exist/i.test(e?.message || "") ? tx(NEED_SQL) : e?.message || String(e));
const ready = (studio) => Array.isArray(studio?.shoot_checklist); // update 43 has been run

// ---------------------------------------------------------------- the template, on the dashboard
export function ChecklistCard() {
  const { studio, updateStudio, projects = [], bookings = [], shoot_checklists: checklists = [], reload } = useData();
  const toast = useToast();
  const [list, setList] = useState(() => templateOf(studio));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(null); // id of the item being renamed
  const saved = useRef(JSON.stringify(templateOf(studio)));
  useEffect(() => { const t = templateOf(studio); if (JSON.stringify(t) !== saved.current) { saved.current = JSON.stringify(t); setList(t); } }, [studio]);
  // Jo's emails go out at the photographer's own 6 pm and 7 am: keep the studio's time zone in step with this device
  useEffect(() => {
    const tz = browserTz();
    if (ready(studio) && tz && studio.checklist_tz !== tz) updateStudio({ checklist_tz: tz }).catch(() => {});
  }, [studio?.checklist_tz]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const missing = missingChecklists({ projects, checklists, bookings });
  const addAll = async () => {
    setBusy("all");
    const rows = missing.map((p) => ({ studio_id: studio.id, project_id: p.id, items: fromTemplate(list) }));
    const { error } = await supabase.from("shoot_checklists").upsert(rows, { onConflict: "project_id", ignoreDuplicates: true });
    setBusy("");
    if (error) return toast(nice(error));
    toast(txn(rows.length, "Checklist added to {n} shoot", "Checklist added to {n} shoots"), true);
    reload();
  };
  const remindersOn = studio.checklist_reminders !== false;

  return (
    <section className="card ck-card" aria-labelledby="ck-h">
      <div className="ck-head">
        <div><h2 id="ck-h" className="h-m">{tx("Shoot checklist")}</h2>
          <p className="sub" style={{ fontSize: 14 }}>{tx("Your own list. Every booked shoot gets a copy to tick off, and changes here are used for new bookings.")}</p></div>
        <Jo mood="think" size={52} />
      </div>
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
      {!list.length && <p className="sub" style={{ fontSize: 14 }}>{tx("Your checklist is empty. Add the things you always need on a shoot.")}</p>}
      <form className="ck-add" onSubmit={add}>
        <label className="ck-sr" htmlFor="ck-new">{tx("New checklist item")}</label>
        <input id="ck-new" value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)} placeholder={tx("e.g. Spare camera strap")} />
        <button className="btn btn-secondary btn-sm" disabled={!cleanText(text)}><Icon name="plus" />{tx("Add")}</button>
      </form>
      {list.length > 0 && <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} disabled={busy === "pdf"} onClick={async () => { setBusy("pdf"); await downloadPdf(studio, list, null, toast); setBusy(""); }}><Icon name="download" />{busy === "pdf" ? tx("Making the PDF…") : tx("Download PDF to print")}</button>}
      <div className="switch">
        <div><b>{tx("Reminders from Jo")}</b><span>{remindersOn ? tx("The evening before a shoot, and the morning of it if anything is still unticked. By email and here on your dashboard.") : tx("Off. Jo won't remind you about unticked items.")}</span></div>
        <Toggle on={remindersOn} label={tx("Reminders from Jo")} onChange={(v) => (ready(studio) ? updateStudio({ checklist_reminders: v }).then(() => toast(v ? tx("Jo will remind you") : tx("Reminders off"), true)).catch((e) => toast(nice(e))) : toast(tx(NEED_SQL)))} />
      </div>
      {missing.length > 0 && ready(studio) && (
        <div className="ck-missing">
          <span>{txn(missing.length, "{n} upcoming shoot has no checklist yet.", "{n} upcoming shoots have no checklist yet.")}</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={!!busy || !list.length} onClick={addAll}>{busy === "all" ? tx("Adding…") : txn(missing.length, "Add to {n} shoot", "Add to all {n}")}</button>
        </div>)}
    </section>
  );
}

// ---------------------------------------------------------------- one shoot's checklist, in the project drawer
export function ProjectChecklist({ project }) {
  const { studio, shoot_checklists: checklists = [], bookings = [], client, reload } = useData();
  const [pdf, setPdf] = useState(false);
  const toast = useToast();
  const c = checklists.find((x) => x.project_id === project.id);
  const [items, setItems] = useState(c?.items || []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setItems(Array.isArray(c?.items) ? c.items : []); }, [c?.id, c?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next) => {
    const before = items;
    setItems(next);
    const { error } = await supabase.from("shoot_checklists").update({ items: next }).eq("id", c.id);
    if (error) { setItems(before); toast(nice(error)); } else reload();
  };
  const create = async () => {
    setBusy(true);
    const { error } = await supabase.from("shoot_checklists").upsert({ studio_id: studio.id, project_id: project.id, items: fromTemplate(templateOf(studio)) }, { onConflict: "project_id", ignoreDuplicates: true });
    setBusy(false);
    if (error) return toast(nice(error));
    toast(tx("Checklist added"), true); reload();
  };

  if (!c) {
    if (!ready(studio)) return null;
    return (
      <section className="card ck-proj">
        <h3 className="h-m">{tx("Shoot checklist")}</h3>
        <p className="sub" style={{ fontSize: 14 }}>{tx("Tick off batteries, cards and the rest before the day. Uses your checklist from the dashboard.")}</p>
        <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={create}><Icon name="check" />{busy ? tx("Adding…") : tx("Add shoot checklist")}</button>
      </section>
    );
  }
  const pr = progress(items);
  return (
    <section className="card ck-proj" aria-labelledby="ck-proj-h">
      <div className="ck-head">
        <h3 id="ck-proj-h" className="h-m">{tx("Shoot checklist")}</h3>
        <span className={`pill ${pr.total && !pr.open ? "p-success" : "p-neutral"}`}>{tx("{a} of {b} done", { a: pr.done, b: pr.total })}</span>
      </div>
      <div className="ck-bar" role="progressbar" aria-valuemin={0} aria-valuemax={pr.total} aria-valuenow={pr.done} aria-label={tx("Checklist progress")}><span style={{ width: pr.pct + "%" }} /></div>
      <ul className="ck-items">
        {items.map((x) => (
          <li key={x.id} className={x.done ? "done" : ""}>
            <label className="check"><input type="checkbox" checked={!!x.done} onChange={() => save(toggleItem(items, x.id))} />{x.text}</label>
            <button type="button" className="ck-icon ck-del" onClick={() => save(removeItem(items, x.id))} aria-label={tx("Remove \"{t}\" from this shoot", { t: x.text })}><Icon name="x" /></button>
          </li>))}
      </ul>
      {!items.length && <p className="sub" style={{ fontSize: 14 }}>{tx("Nothing on this shoot's list.")}</p>}
      <form className="ck-add" onSubmit={(e) => { e.preventDefault(); if (!cleanText(text)) return; if (items.length >= MAX_ITEMS) return toast(tx("That's the most a checklist can hold.")); save(addItem(items, text, { done: false })); setText(""); }}>
        <label className="ck-sr" htmlFor={`ck-add-${project.id}`}>{tx("Add an item for this shoot")}</label>
        <input id={`ck-add-${project.id}`} value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)} placeholder={tx("Add something for this shoot only")} />
        <button className="btn btn-ghost btn-sm" disabled={!cleanText(text)}><Icon name="plus" />{tx("Add")}</button>
      </form>
      <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-start" }} disabled={pdf} onClick={async () => {
        setPdf(true);
        const b = bookings.filter((x) => x.project_id === project.id).sort((x, y) => (x.starts_at > y.starts_at ? 1 : -1))[0];
        await downloadPdf(studio, items, { title: project.title, client: client(project.client_id).name, day: project.session_date || b?.starts_at || "", location: b?.location || "" }, toast);
        setPdf(false);
      }}><Icon name="download" />{pdf ? tx("Making the PDF…") : tx("Download PDF")}</button>
      <p className="sub" style={{ fontSize: 12 }}>{tx("Changes here are for this shoot only. Edit your checklist for every shoot on the dashboard.")}</p>
    </section>
  );
}

// ---------------------------------------------------------------- Jo's banner on the dashboard
export function ChecklistNudge() {
  const { studio, projects = [], bookings = [], shoot_checklists: checklists = [], client } = useData();
  const ui = useUi();
  if (!ready(studio) || studio.checklist_reminders === false) return null;
  const due = dueShoots({ projects, checklists, bookings });
  if (!due.length) return null;
  const top = due[0];
  const who = first(client(top.project.client_id).name);
  const when = top.days === 0 ? tx("today") : tx("tomorrow");
  const list = top.open.slice(0, 4).map((x) => x.text).join(", ") + (top.open.length > 4 ? ", …" : "");
  return (
    <section className="card ck-nudge" role="status">
      <Jo mood={top.days === 0 ? "hello" : "think"} size={64} />
      <div className="ck-nudge-text">
        <b>{txn(top.open.length, "{who}'s shoot is {when}. {n} thing still to tick off.", "{who}'s shoot is {when}. {n} things still to tick off.", { who, when })}</b>
        <span>{list}{due.length > 1 ? ` · ${txn(due.length - 1, "and {n} more shoot", "and {n} more shoots")}` : ""}</span>
        <span className="sub">{fday(top.day)} · {top.project.title}</span>
      </div>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => ui?.setOpenProject?.(top.project.id)}>{tx("Open checklist")}</button>
    </section>
  );
}
