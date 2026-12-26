// The first win: three steps on the dashboard for a new studio, until it has sent something real.
// Example data (…@example.com clients) never counts. Goes away by itself once an invoice, quote or gallery has been sent.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useData } from "../lib/data";
import { useUi } from "./Shell";
import Icon from "./Icon";
import { tx } from "../lib/i18n";
import { firstWin } from "../lib/firstWin";

export default function FirstWin() {
  const { studio, clients = [], invoices = [], galleries = [] } = useData();
  const ui = useUi();
  const key = `jv-first-win-${studio.id}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === "off"; } catch { return false; } });
  const w = firstWin({ clients, invoices, galleries });
  if (hidden || w.sent) return null;
  const hide = () => { setHidden(true); try { localStorage.setItem(key, "off"); } catch { /* private window */ } };
  const at = !w.client ? 0 : !w.made ? 1 : 2;
  const steps = [
    { title: tx("Add your clients"), sub: tx("Import a list from Excel or CSV, or add one by hand."), act: <>
      <Link className="btn btn-primary btn-sm" to="/clients?import=1"><Icon name="file" />{tx("Import a list")}</Link>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => ui.open("client")}><Icon name="plus" />{tx("Add a client")}</button></> },
    { title: tx("Make your first invoice or gallery"), sub: tx("Start with a real job you're working on now."), act: <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => ui.open("invoice")}><Icon name="receipt" />{tx("New invoice")}</button>
      <Link className="btn btn-secondary btn-sm" to="/galleries?new=1"><Icon name="image" />{tx("New gallery")}</Link></> },
    { title: tx("Send it to your client"), sub: tx("They open it from one link, on any phone."), act: w.draftInvoice
      ? <button type="button" className="btn btn-primary btn-sm" onClick={() => ui.sendInvoice(w.draftInvoice.id)}><Icon name="receipt" />{tx("Open and send")}</button>
      : w.draftGallery ? <button type="button" className="btn btn-primary btn-sm" onClick={() => ui.setOpenGallery(w.draftGallery.id)}><Icon name="image" />{tx("Open and send")}</button> : null },
  ];
  return (
    <section className="card first-win" aria-labelledby="first-win">
      <div className="head">
        <div><h2 id="first-win" className="h-m">{tx("Your first 10 minutes")}</h2>
          <p className="sub" style={{ marginTop: 4 }}>{tx("{n} of 3 done", { n: at })}</p></div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={hide}>{tx("Hide")}</button>
      </div>
      <ol className="todo">
        {steps.map((s, i) => (
          <li key={i} className={`todo-item${i < at ? " done" : i > at ? " next" : ""}`} aria-current={i === at ? "step" : undefined}>
            <span className="fw-num">{i < at ? <Icon name="check" /> : i + 1}</span>
            <div className="todo-text"><b>{s.title}</b><span>{s.sub}</span></div>
            {i === at && s.act && <div className="fw-act">{s.act}</div>}
          </li>
        ))}
      </ol>
    </section>
  );
}
