// The studio's call sheet for a project: call time, location, contact, the team and the day's schedule.
// "Let the client fill in the vendors" puts it on their client page, where they type each vendor's name and phone.
import { useState } from "react";
import { useData } from "../lib/data";
import { tx } from "../lib/i18n";
import { first } from "../lib/format";
import { callSheetPdf, crewLink, defaultsFrom, fdateLong, newRow, newSheet } from "../lib/callSheet";
import { logoUrl } from "./StudioLogo";
import Icon from "./Icon";
import { CloseBtn, CopyBox, Modal, TimeInput, Toggle, useToast } from "./ui";

export default function CallSheetEditor({ projectId, onClose }) {
  const { project, client, bookings = [], studio, update, updateStudio } = useData();
  const toast = useToast();
  const p = project(projectId);
  const c = client(p.client_id);
  const booking = bookings.filter((b) => b.project_id === p.id).sort((a, b) => (a.starts_at > b.starts_at ? 1 : -1))[0];
  const [s, setS] = useState(() => p.call_sheet ? { ...newSheet({ studio, client: c, project: p, booking }), ...p.call_sheet } : newSheet({ studio, client: c, project: p, booking }));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(!!p.call_sheet);
  // The shoot date is the project's session date (the sheet, PDF and client page all read it from there).
  // Editable here so a call sheet can be finished without opening the project.
  const [date, setDate] = useState(p.session_date ? String(p.session_date).slice(0, 10) : "");
  const dated = { ...p, session_date: date || null };
  const set = (patch) => setS((x) => ({ ...x, ...patch }));
  const row = (key, id, patch) => setS((x) => ({ ...x, [key]: x[key].map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const drop = (key, id) => setS((x) => ({ ...x, [key]: x[key].filter((r) => r.id !== id) }));
  const move = (key, id, d) => setS((x) => { const a = [...x[key]]; const i = a.findIndex((r) => r.id === id); const j = i + d; if (j < 0 || j >= a.length) return x; [a[i], a[j]] = [a[j], a[i]]; return { ...x, [key]: a }; });

  const save = async (e, extra) => {
    e?.preventDefault();
    setBusy(true);
    const next = { ...s, ...extra, crew: s.crew.filter((r) => r.locked || r.role.trim() || r.name.trim()), schedule: s.schedule.filter((r) => r.time || r.label.trim()) };
    try {
      await update("projects", p.id, { call_sheet: next, ...(date !== (p.session_date ? String(p.session_date).slice(0, 10) : "") ? { session_date: date || null } : {}) });
      setS(next); setSaved(true);
      updateStudio({ call_sheet_defaults: defaultsFrom(next) }).catch(() => {});
      toast(extra?.shared === true ? tx("{name} can now fill in the vendors on their client page.", { name: first(c.name) }) : tx("Call sheet saved"));
    } catch (x) { toast(x.message); }
    setBusy(false);
  };
  const pdf = async () => {
    try { await callSheetPdf({ sheet: s, project: dated, studio, logoPath: studio.plan !== "free" ? studio.logo_path : null, logoUrl: studio.plan !== "free" && studio.logo_path ? logoUrl(studio.logo_path) : "" }); }
    catch (x) { toast(x.message); }
  };
  const fromClient = p.call_sheet?.client_updated_at;

  return (
    <Modal label={tx("Call sheet")} onClose={onClose} wide>
      <form className="cs-edit" onSubmit={save}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div><p className="eyebrow">{tx("Call sheet")}</p><h2 className="h-l">{p.title}</h2><p className="sub">{fdateLong(date)}</p></div>
          <CloseBtn onClick={onClose} />
        </div>
        {fromClient && <p className="cs-note"><Icon name="check" />{tx("{name} filled in the vendors.", { name: first(c.name) })}</p>}

        <div className="form-grid">
          <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="cs-head">{tx("Heading")}</label><input id="cs-head" value={s.heading} onChange={(e) => set({ heading: e.target.value })} placeholder={tx("e.g. Akose & Family's Production")} /></div>
          <div className="field"><label htmlFor="cs-date">{tx("Date")}</label><input id="cs-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="field"><label htmlFor="cs-time">{tx("Call time")}</label><TimeInput id="cs-time" label={tx("Call time")} value={s.call_time} onChange={(v) => set({ call_time: v })} /></div>
          <div className="field"><label htmlFor="cs-contact">{tx("Studio contact")}</label><input id="cs-contact" type="tel" value={s.contact} onChange={(e) => set({ contact: e.target.value })} placeholder="+234 …" /></div>
          <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="cs-loc">{tx("Location")}</label><input id="cs-loc" value={s.location} onChange={(e) => set({ location: e.target.value })} placeholder={tx("e.g. Zion Court, Ikate, Lekki")} /></div>
        </div>

        <fieldset className="cs-block">
          <legend className="h-m">{tx("Team")}</legend>
          <p className="sub" style={{ fontSize: 13, margin: 0 }}>{tx("Leave a vendor's name empty and {name} can fill it in. Give each person their own call time, or leave it empty to use the main call time.", { name: first(c.name) })}</p>
          <div className="cs-rows">
            <div className="cs-row cs-head" aria-hidden="true"><span>{tx("Role")}</span><span>{tx("Name")}</span><span>{tx("Phone")}</span><span>{tx("Call time")}</span><span /></div>
            {s.crew.map((r, i) => (
              <div className="cs-row" key={r.id}>
                <input aria-label={tx("Role")} value={r.role} onChange={(e) => row("crew", r.id, { role: e.target.value })} placeholder={tx("e.g. Videographer")} />
                <input aria-label={tx("Name")} value={r.name} onChange={(e) => row("crew", r.id, { name: e.target.value })} placeholder={r.locked ? "" : tx("Client can fill")} />
                <input aria-label={tx("Phone")} type="tel" value={r.phone} onChange={(e) => row("crew", r.id, { phone: e.target.value })} />
                <TimeInput label={tx("{role}: call time", { role: r.role || tx("Team") })} value={r.call_time || ""} onChange={(v) => row("crew", r.id, { call_time: v })} />
                <span className="cs-tools">
                  <button type="button" className="icon-btn" aria-label={tx("Move up")} disabled={i === 0} onClick={() => move("crew", r.id, -1)}>↑</button>
                  {r.locked ? <span className="cs-lock" title={tx("Only you can change this row")}><Icon name="lock" /></span>
                    : <button type="button" className="icon-btn" aria-label={tx("Remove")} onClick={() => drop("crew", r.id)}><Icon name="trash" /></button>}
                </span>
              </div>
            ))}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => set({ crew: [...s.crew, newRow({ role: "", name: "", phone: "", call_time: "" })] })}><Icon name="plus" />{tx("Add a role")}</button>
        </fieldset>

        <fieldset className="cs-block">
          <legend className="h-m">{tx("Schedule")}</legend>
          <div className="cs-rows">
            {s.schedule.map((r, i) => (
              <div className="cs-row cs-row-sched" key={r.id}>
                <TimeInput label={tx("Time")} value={r.time} onChange={(v) => row("schedule", r.id, { time: v })} />
                <input aria-label={tx("What happens")} value={r.label} onChange={(e) => row("schedule", r.id, { label: e.target.value })} placeholder={tx("e.g. Second look, family portraits")} />
                <span className="cs-tools">
                  <button type="button" className="icon-btn" aria-label={tx("Move up")} disabled={i === 0} onClick={() => move("schedule", r.id, -1)}>↑</button>
                  <button type="button" className="icon-btn" aria-label={tx("Remove")} onClick={() => drop("schedule", r.id)}><Icon name="trash" /></button>
                </span>
              </div>
            ))}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => set({ schedule: [...s.schedule, newRow({ time: "", label: "" })] })}><Icon name="plus" />{tx("Add a time")}</button>
        </fieldset>

        <div className="field"><label htmlFor="cs-note">{tx("Note at the bottom")}</label><textarea id="cs-note" rows={3} value={s.note} onChange={(e) => set({ note: e.target.value })} /></div>

        <div className="cs-share">
          <div className="switch" style={{ border: 0, padding: 0 }}>
            <div><b>{tx("Let {name} fill in the vendors", { name: first(c.name) })}</b><span>{tx("It shows on their client page. They can add names and phones, nothing else.")}</span></div>
            <Toggle on={!!s.shared} label={tx("Let the client fill in the vendors")} onChange={(v) => { set({ shared: v }); save(null, { shared: v }); }} />
          </div>
          {saved && <div className="field"><label>{tx("Link for the crew (view only)")}</label><CopyBox value={crewLink(p.call_sheet_token)} /></div>}
        </div>

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-secondary" onClick={pdf}><Icon name="download" />{tx("Download PDF")}</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? tx("Saving…") : tx("Save call sheet")}</button>
        </div>
      </form>
    </Modal>
  );
}
