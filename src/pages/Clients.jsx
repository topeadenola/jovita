import { useState } from "react";
import { useData } from "../lib/data";
import { useUi } from "../components/Shell";
import Icon from "../components/Icon";
import { Avatar, CloseBtn, Drawer, Empty, Modal, Pill, useToast } from "../components/ui";
import { clientMatches, fdate, fday, first, invState, money, projPill } from "../lib/format";
import { BookingForm } from "./Bookings";
import ImportClients from "../components/ImportClients";
import { tx } from "../lib/i18n";
import SendContract from "../components/SendContract";
import CallSheetEditor from "../components/CallSheetEditor";
import { newSheet } from "../lib/callSheet";

// Where a call sheet stands, in a few words (same wording as the project drawer)
const sheetState = (p, c) => p.call_sheet.client_updated_at ? tx("{name} filled in the vendors", { name: first(c.name) })
  : p.call_sheet.shared ? tx("On {name}'s client page, waiting for vendors", { name: first(c.name) }) : tx("Ready. Share it with {name} or the crew", { name: first(c.name) });

// A new call sheet from the client's page. A call sheet belongs to a shoot (a project), so pick one of theirs,
// or "A new shoot" and Jovita makes the project quietly (like Send a contract does). The sheet is started straight away
// from what Jovita knows, then opens in the call sheet editor.
function NewCallSheet({ c, onClose, onMade }) {
  const { projects, bookings = [], studio, insert, update } = useData();
  const toast = useToast();
  const free = projects.filter((p) => p.client_id === c.id && !p.call_sheet).sort((a, b) => ((a.session_date || "") < (b.session_date || "") ? 1 : -1));
  const [pid, setPid] = useState(free[0]?.id || "new");
  const [title, setTitle] = useState(tx("{name}'s shoot", { name: first(c.name) }));
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    if (pid === "new" && !title.trim()) return toast(tx("Give the shoot a name."));
    setBusy(true);
    try {
      let p = projects.find((x) => x.id === pid);
      if (pid === "new") p = await insert("projects", { client_id: c.id, title: title.trim(), type: "Portrait", stage: "booked", amount: 0, currency: studio.home_currency, session_date: date || null });
      const booking = bookings.filter((b) => b.project_id === p.id).sort((a, b) => (a.starts_at > b.starts_at ? 1 : -1))[0];
      await update("projects", p.id, { call_sheet: newSheet({ studio, client: c, project: p, booking }) });
      onMade(p.id);
    } catch (x) { toast(x.message); setBusy(false); }
  };
  return (
    <Modal label={tx("New call sheet")} onClose={onClose}>
      <form className="stack" onSubmit={go}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><h2 className="h-m">{tx("New call sheet for {name}", { name: first(c.name) })}</h2><CloseBtn onClick={onClose} /></div>
        <div className="field"><label htmlFor="ncs-p">{tx("Which shoot is it for?")}</label>
          <select id="ncs-p" value={pid} onChange={(e) => setPid(e.target.value)}>
            {free.map((p) => <option key={p.id} value={p.id}>{p.title}{p.session_date ? ` · ${fday(p.session_date)}` : ""}</option>)}
            <option value="new">{tx("A new shoot")}</option>
          </select></div>
        {pid === "new" && <div className="form-grid">
          <div className="field"><label htmlFor="ncs-t">{tx("Shoot name")}</label><input id="ncs-t" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="field"><label htmlFor="ncs-d">{tx("Date")}</label><input id="ncs-d" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>}
        <p className="sub" style={{ fontSize: 13 }}>{pid === "new" ? tx("Jovita keeps it with a new project for this shoot, so it can go on {name}'s client page and with their invoice.", { name: first(c.name) }) : tx("Jovita starts it from this job: date, client, your contact and the usual roles.")}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><button type="button" className="btn btn-ghost" onClick={onClose}>{tx("Cancel")}</button><button className="btn btn-primary" disabled={busy}>{busy ? tx("Starting…") : tx("Start the call sheet")}</button></div>
      </form>
    </Modal>
  );
}

function ClientDrawer({ c, onClose }) {
  const { projects, invoices, update, remove } = useData();
  const { open, setOpenProject, setOpenInvoice } = useUi();
  const [booking, setBooking] = useState(false);
  const docs = invoices.filter((i) => i.client_id === c.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const toast = useToast();
  const [f, setF] = useState({ name: c.name, email: c.email || "", phone: c.phone || "", city: c.city || "", address: c.address || "", company: c.company || "", status: c.status });
  const [del, setDel] = useState(false);
  const [contract, setContract] = useState(false);
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [sheetId, setSheetId] = useState(null); // the project whose call sheet is open in the editor
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const ps = projects.filter((p) => p.client_id === c.id);
  const sheets = ps.filter((p) => p.call_sheet).sort((a, b) => ((a.session_date || a.created_at || "") < (b.session_date || b.created_at || "") ? 1 : -1));
  const withSheet = (i) => projects.find((p) => p.id === i.project_id && p.call_sheet?.shared);
  const owes = invoices.filter((i) => i.client_id === c.id && i.status === "sent");
  return (
    <Drawer label={c.name} onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <div className="who"><Avatar name={c.name} size={52} /><div><h2 className="h-l">{c.name}</h2><p className="sub">{c.company ? <>{c.company}{" · "}</> : null}{c.city || tx("No city")}· {c.status === "lead" ? tx("Lead") : tx("Client")}{" "}{tx("since")}{" "}{fdate(c.created_at)}</p></div></div>
        <CloseBtn onClick={onClose} />
      </div>
      <div className="client-create">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onClose(); open("quote", c.id); }}><Icon name="file" />{tx("Quote")}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onClose(); open("invoice", c.id); }}><Icon name="receipt" />{tx("Invoice")}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBooking(true)}><Icon name="calendar" />{tx("Booking")}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onClose(); open("project", c.id); }}><Icon name="folder" />{tx("Project")}</button>
      </div>
      {owes.length > 0 && <div className="card" style={{ background: "var(--warning-tint)", borderColor: "var(--warning-tint)" }}><b>{tx("Owes you")}{" "}{owes.map((i) => money(i.amount, i.currency)).join(" + ")}</b></div>}
      <form className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }} onSubmit={async (e) => {
        e.preventDefault();
        // Address is saved only once it's filled in (it needs update 30 in Supabase)
        const { address, company, ...rest } = f;
        try { await update("clients", c.id, { ...rest, ...(address.trim() || c.address ? { address: address.trim() } : {}), ...(company.trim() || c.company ? { company: company.trim() } : {}) }); toast(tx("Client saved")); } catch (x) { toast(x.message); }
      }}>
        <h3 className="h-m">{tx("Details")}</h3>
        <div className="form-grid">
          <div className="field"><label htmlFor="cd-name">{tx("Name")}</label><input id="cd-name" value={f.name} onChange={set("name")} /></div>
          <div className="field"><label htmlFor="cd-company">{tx("Company (optional)")}</label><input id="cd-company" value={f.company} onChange={set("company")} placeholder={tx("e.g. Global Cars")} /></div>
          <div className="field"><label htmlFor="cd-city">{tx("City")}</label><input id="cd-city" value={f.city} onChange={set("city")} /></div>
          <div className="field"><label htmlFor="cd-email">{tx("Email")}</label><input id="cd-email" type="email" value={f.email} onChange={set("email")} /></div>
          <div className="field"><label htmlFor="cd-phone">{tx("Phone")}</label><input id="cd-phone" value={f.phone} onChange={set("phone")} /></div>
          <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="cd-address">{tx("Address")}</label><input id="cd-address" value={f.address} onChange={set("address")} placeholder={tx("Street, area, city")} /></div>
          <div className="field"><label htmlFor="cd-status">{tx("Status")}</label><select id="cd-status" value={f.status} onChange={set("status")}><option value="lead">{tx("Lead")}</option><option value="client">{tx("Client")}</option></select></div>
        </div>
        <button className="btn btn-primary" style={{ alignSelf: "flex-start" }}>{tx("Save")}</button>
      </form>
      <section className="card">
        <div className="head" style={{ marginBottom: 8 }}><h3 className="h-m">{tx("Projects")}</h3><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><button className="btn btn-ghost btn-sm" onClick={() => setContract(true)}><Icon name="send" />{tx("Send a contract")}</button><button className="btn btn-ghost btn-sm" onClick={() => { onClose(); open("project", c.id); }}><Icon name="plus" />{tx("New project")}</button></div></div>
        <div className="todo">
          {ps.map((p) => { const pl = projPill(p); return (<div className="todo-item" key={p.id}><div className="todo-text"><b>{p.title}</b><span>{fday(p.session_date)} · {money(p.amount, p.currency)}</span></div><Pill c={pl.c}>{pl.k}</Pill><button className="btn btn-ghost btn-sm" onClick={() => { onClose(); setOpenProject(p.id); }}>{tx("Open")}</button></div>); })}
          {!ps.length && <p className="sub">{tx("No projects yet.")}</p>}
        </div>
      </section>
      <section className="card">
        <div className="head" style={{ marginBottom: 8 }}><h3 className="h-m">{tx("Quotes and invoices")}</h3></div>
        <div className="todo">
          {docs.map((i) => { const st = invState(i); return (<div className="todo-item" key={i.id}><div className="todo-text"><b>{i.kind === "quote" ? tx("Quote") : tx("Invoice")}{i.number ? ` #${i.number}` : ""}{i.label ? ` · ${i.label}` : ""}</b><span>{fdate(i.created_at)} · {money(i.amount, i.currency)}{withSheet(i) ? ` · ${tx("with the call sheet")}` : ""}</span></div><Pill c={st.c}>{tx(st.k)}</Pill><button className="btn btn-ghost btn-sm" onClick={() => { onClose(); setOpenInvoice(i.id); }}>{tx("Open")}</button></div>); })}
          {!docs.length && <p className="sub">{tx("No quotes or invoices yet.")}</p>}
        </div>
      </section>
      <section className="card">
        <div className="head" style={{ marginBottom: 8 }}><h3 className="h-m">{tx("Call sheets")}</h3><button className="btn btn-ghost btn-sm" onClick={() => setNewSheetOpen(true)}><Icon name="plus" />{tx("New call sheet")}</button></div>
        <div className="todo">
          {sheets.map((p) => (<div className="todo-item" key={p.id}><div className="todo-text"><b>{p.call_sheet.heading || p.title}</b><span>{p.session_date ? fday(p.session_date) : tx("No date yet")} · {sheetState(p, c)}</span></div><button className="btn btn-ghost btn-sm" onClick={() => setSheetId(p.id)}><Icon name="file" />{tx("Edit")}</button></div>))}
          {!sheets.length && <p className="sub">{tx("No call sheets yet. Start one here, or tick \"Add the call sheet\" when you send an invoice.")}</p>}
        </div>
      </section>
      {del ? (
        <div className="card" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", borderColor: "var(--danger)" }}>
          <p style={{ flex: 1, minWidth: 200 }}>{tx("Delete")}{" "}{first(c.name)}{tx("? This also deletes their projects, invoices and messages.")}</p>
          <button className="btn btn-ghost btn-sm" onClick={() => setDel(false)}>{tx("Keep")}</button>
          <button className="btn btn-sm" style={{ background: "var(--danger-tint)", color: "var(--danger)" }} onClick={async () => { await remove("clients", c.id); toast(tx("Client deleted")); onClose(); }}>{tx("Delete client")}</button>
        </div>
      ) : <button className="btn btn-ghost" style={{ alignSelf: "flex-start", color: "var(--danger)" }} onClick={() => setDel(true)}>{tx("Delete client")}</button>}
      {booking && <BookingForm initial={{ client_id: c.id }} onClose={() => setBooking(false)} />}
      {contract && <SendContract clientId={c.id} onClose={() => setContract(false)} />}
      {newSheetOpen && <NewCallSheet c={c} onClose={() => setNewSheetOpen(false)} onMade={(pid) => { setNewSheetOpen(false); setSheetId(pid); }} />}
      {sheetId && projects.some((p) => p.id === sheetId) && <CallSheetEditor projectId={sheetId} onClose={() => setSheetId(null)} />}
    </Drawer>
  );
}

// Download the clients on screen (the tab and search you're on) as a CSV that opens in Excel, Google Sheets or Pixieset
function exportClients(list) {
  const q = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [["Name", "Company", "Email", "Phone", "City", "Address", "Type", "Added"], ...list.map((c) => [c.name, c.company, c.email, c.phone, c.city, c.address, c.status === "lead" ? "Lead" : "Client", (c.created_at || "").slice(0, 10)])];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `jovita-clients-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Clients() {
  const { clients, projects, invoices } = useData();
  const { q, open } = useUi();
  const [tab, setTab] = useState("all");
  const [sel, setSel] = useState(null);
  const [imp, setImp] = useState(() => new URLSearchParams(location.search).get("import") === "1");
  const ql = q.toLowerCase();
  const list = clients.filter((c) => (tab === "all" || c.status === tab) && (!ql || clientMatches(c, ql)));
  const selected = clients.find((c) => c.id === sel);
  const tabs = [["all", "All", clients.length], ["client", "Clients", clients.filter((c) => c.status === "client").length], ["lead", "Leads", clients.filter((c) => c.status === "lead").length]];

  return (
    <>
      <div className="head"><div><p className="eyebrow">{tx("Clients")}</p><h1 className="h-l">{tx("Everyone you work with")}</h1></div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button className="btn btn-secondary" onClick={() => setImp(true)}><Icon name="file" />{tx("Import from file")}</button>
          {clients.length > 0 && <button className="btn btn-secondary" onClick={() => exportClients(list)}><Icon name="download" />{tx("Export")}</button>}
          <button className="btn btn-primary" onClick={() => open("client")}><Icon name="plus" />{tx("Add client")}</button></div></div>
      {!clients.length ? <Empty icon="users" title={tx("No clients yet")} text={tx(
        "Add your first client, or bring everyone over from a spreadsheet in one go."
      )} action={<div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}><button className="btn btn-primary" onClick={() => setImp(true)}>{tx("Import from CSV or Excel")}</button><button className="btn btn-secondary" onClick={() => open("client")}>{tx("Add one client")}</button></div>} /> : (
        <>
          <div className="tabs" role="tablist">{tabs.map(([k, l, n]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{tx(l)} <span className="count">{n}</span></button>)}</div>
          <div className="tablewrap"><table><thead><tr><th>{tx("Name")}</th><th>{tx("Status")}</th><th>{tx("Projects")}</th><th>{tx("Owes you")}</th><th>{tx("Phone")}</th><th>{tx("Added")}</th></tr></thead><tbody>
            {list.map((c) => {
              const owe = invoices.filter((i) => i.client_id === c.id && i.status === "sent");
              return (
                <tr className="click" key={c.id} tabIndex={0} onClick={() => setSel(c.id)} onKeyDown={(e) => e.key === "Enter" && setSel(c.id)}>
                  <td><div className="who"><Avatar name={c.name} /><div><b>{c.name}</b><small>{[c.company, c.email, c.city].filter(Boolean).join(" · ")}</small></div></div></td>
                  <td><Pill c={c.status === "lead" ? "p-info" : "p-neutral"}>{c.status === "lead" ? tx("Lead") : tx("Client")}</Pill></td>
                  <td className="num">{projects.filter((p) => p.client_id === c.id).length}</td>
                  <td className="num">{owe.length ? owe.map((i) => money(i.amount, i.currency)).join(", ") : "—"}</td>
                  <td className="num">{c.phone || "—"}</td>
                  <td>{fdate(c.created_at)}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={6} className="sub">{tx("No one matches \"")}{q}".</td></tr>}
          </tbody></table></div>
        </>
      )}
      {imp && <ImportClients onClose={() => setImp(false)} />}
      {selected && <ClientDrawer key={selected.id} c={selected} onClose={() => setSel(null)} />}
    </>
  );
}
