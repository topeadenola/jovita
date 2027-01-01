// A call sheet as the client (on their client page) or the crew (view-only link) sees it.
// On the client page, the vendor rows the studio left open can be filled in: name and phone.
import { useState } from "react";
import { supabase } from "../supabase";
import { tx } from "../lib/i18n";
import { callSheetPdf, fdateLong, ftime12 } from "../lib/callSheet";
import { logoUrl } from "./StudioLogo";
import Icon from "./Icon";
import { useToast } from "./ui";

export default function CallSheetView({ data, token, onSaved, title }) {
  const toast = useToast();
  const { sheet, project, studio, editable } = data;
  const [crew, setCrew] = useState(() => (sheet.crew || []).map((r) => ({ ...r })));
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const setRow = (id, patch) => { setCrew((cs) => cs.map((r) => (r.id === id ? { ...r, ...patch } : r))); setDirty(true); };
  const save = async () => {
    setBusy(true);
    const { data: out, error } = await supabase.rpc("portal_save_call_sheet", { p_token: token, p_crew: crew.map(({ id, name, phone }) => ({ id, name, phone })) });
    setBusy(false);
    if (error) return toast(error.message);
    setDirty(false); toast(tx("Saved. {name} can see your vendors now.", { name: studio.name }), true);
    onSaved?.(out);
  };
  const pdf = async () => {
    try { await callSheetPdf({ sheet: { ...sheet, crew }, project, studio, logoPath: null, logoUrl: studio.logo_path ? logoUrl(studio.logo_path) : "" }); }
    catch (e) { toast(e.message); }
  };
  const open = crew.filter((r) => !r.locked);
  const sched = (sheet.schedule || []).filter((r) => r.time || r.label);
  return (
    <section className="card cs-view" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h2 className="h-m">{title || tx("Call sheet")}</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={pdf}><Icon name="download" />{tx("Download PDF")}</button>
      </div>
      <dl className="cs-facts">
        <div><dt>{tx("Date")}</dt><dd>{fdateLong(project.session_date)}</dd></div>
        {sheet.call_time && <div><dt>{tx("Call time")}</dt><dd>{ftime12(sheet.call_time)}</dd></div>}
        {sheet.location && <div><dt>{tx("Location")}</dt><dd>{sheet.location}</dd></div>}
        {sheet.contact && <div><dt>{tx("Studio contact")}</dt><dd><a href={`tel:${sheet.contact.replace(/[^\d+]/g, "")}`}>{sheet.contact}</a></dd></div>}
      </dl>
      {sched.length > 0 && (
        <div><h3 className="cs-label">{tx("Schedule")}</h3>
          <ul className="cs-sched">{sched.map((r) => <li key={r.id}><span className="num">{ftime12(r.time)}</span><b>{r.label}</b></li>)}</ul></div>
      )}
      <div><h3 className="cs-label">{tx("Team")}</h3>
        {editable && open.length > 0 && <p className="sub" style={{ fontSize: 13, margin: "0 0 8px" }}>{tx("Please add the name and phone number of each vendor you've booked, so everyone can reach each other on the day.")}</p>}
        <ul className="cs-team">
          {crew.filter((r) => r.role || r.name).map((r) => (
            <li key={r.id}>
              <span className="cs-role">{r.role}{r.call_time && <span className="cs-call"> · {tx("Call")} {ftime12(r.call_time)}</span>}</span>
              {editable && !r.locked ? (
                <div className="cs-inputs">
                  <input aria-label={tx("{role}: name", { role: r.role })} placeholder={tx("Name")} value={r.name || ""} maxLength={80} onChange={(e) => setRow(r.id, { name: e.target.value })} />
                  <input aria-label={tx("{role}: phone", { role: r.role })} placeholder={tx("Phone")} type="tel" value={r.phone || ""} maxLength={40} onChange={(e) => setRow(r.id, { phone: e.target.value })} />
                </div>
              ) : (
                <div className="cs-who"><b>{r.name || <span className="sub">{tx("To be confirmed")}</span>}</b>{r.phone && <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a>}</div>
              )}
            </li>
          ))}
        </ul>
      </div>
      {editable && open.length > 0 && <button type="button" className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy || !dirty} onClick={save}>{busy ? tx("Saving…") : tx("Save vendors")}</button>}
      {sheet.note && <p className="sub" style={{ fontSize: 13, whiteSpace: "pre-line" }}>{sheet.note}</p>}
    </section>
  );
}
