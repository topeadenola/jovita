import { createContext, useContext, useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { invState, langPatch } from "../lib/format";
import { useToast } from "./ui";
import Icon, { Mark } from "./Icon";
import { ClientForm, InvoiceForm, ProjectForm, SessionForm } from "./Forms";
import ProjectDrawer from "./ProjectDrawer";
import { tx } from "../lib/i18n";
import { LangSwitch } from "./Lang";
import AskJovita from "./AskJovita";
import StudioLogo from "./StudioLogo";
import InvoiceEditor from "./InvoiceEditor";
import GalleryEditor from "./GalleryEditor";
import PaidMoment from "./PaidMoment";
import { useActions } from "../lib/actions";
import Reminders from "./Reminders";
import { PlanBadge, SideStorage, UpgradeSheet } from "./Upgrade";
import { loadPlan, planFromStudio } from "../lib/plan";
import { stillRunning } from "../lib/eventDrop";
import { AskIcon } from "./Jo";
import { applyTheme, resolve } from "../lib/theme";

const UiCtx = createContext(null);
export const useUi = () => useContext(UiCtx);

const NAV = [
  ["/", "Today", "today"], ["/galleries", "Galleries", "image"], ["/inbox", "Inbox", "inbox"], ["/clients", "Clients", "users"],
  ["/projects", "Projects", "folder"], ["/calendar", "Calendar", "calendar"], ["/bookings", "Bookings", "clock"], ["/money", "Money", "wallet"], ["/events", "Event Drop", "camera"],
  ["/settings", "Settings", "settings"],
];

export default function Shell({ children }) {
  const { studio, messages, invoices, clients, updateStudio } = useData();
  const { invoiceAction } = useActions();
  const toast = useToast();
  const [q, setQ] = useState("");
  // The Jovita team gets a link to Jovita HQ (the admin). Nobody else sees it; HQ checks again on its side.
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => { supabase.rpc("is_admin").then(({ data }) => setIsAdmin(data === true), () => {}); }, []);
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState(null); // {kind, pre}
  const [openProject, setOpenProject] = useState(null);
  const [ask, setAsk] = useState(false);
  const [plan, setPlan] = useState(() => planFromStudio(studio));
  const [upgrade, setUpgrade] = useState(false);
  useEffect(() => { loadPlan(studio).then(setPlan); }, [studio.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Event Drop is Studio only. Free and Pro don't see it, unless they still have an event running from their Studio days,
  // or another studio invited them to edit one.
  const [dropAccess, setDropAccess] = useState(false);
  const studioDrop = plan.plan === "studio" || isAdmin;
  useEffect(() => {
    if (studioDrop) return;
    supabase.from("event_drops").select("id,studio_id,event_date,created_at").limit(200)
      .then(({ data }) => setDropAccess((data || []).some(stillRunning)), () => {});
  }, [studioDrop, studio.id]);
  const showDrop = studioDrop || dropAccess;
  const [openInvoice, setOpenInvoice] = useState(null);
  const [sendFirst, setSendFirst] = useState(false); // open the invoice straight on its Send dialog
  const [openGallery, setOpenGallery] = useState(null);
  const [mode, setMode] = useState(() => document.documentElement.dataset.theme || resolve(studio.theme || "auto"));
  useEffect(() => {
    const h = (e) => setMode(e.detail.theme);
    window.addEventListener("jovita:theme", h);
    return () => window.removeEventListener("jovita:theme", h);
  }, []);
  const flipMode = () => {
    const next = mode === "dark" ? "light" : "dark";
    applyTheme(next);
    updateStudio({ theme: next }).catch(() => {});
  };
  // Announcements from Jovita HQ (dismissed ones stay hidden on this device)
  const [news, setNews] = useState([]);
  useEffect(() => {
    let hidden = []; try { hidden = JSON.parse(localStorage.getItem("jovita-news-hidden") || "[]"); } catch { /* private window */ }
    supabase.from("announcements").select("id,title,body,level,link,audience").then(({ data }) => setNews((data || []).filter((a) => !hidden.includes(a.id) && (a.audience === "all" || a.audience === (studio.plan || "free")))));
  }, [studio.plan]);
  const hideNews = (id) => { setNews((l) => l.filter((a) => a.id !== id)); try { const h = JSON.parse(localStorage.getItem("jovita-news-hidden") || "[]"); localStorage.setItem("jovita-news-hidden", JSON.stringify([...h, id])); } catch { /* ignore */ } };
  const loc = useLocation();
  const nav = useNavigate();
  // Square corners across the signed-in app (see square.css); client pages and HQ keep their own look
  useEffect(() => {
    document.documentElement.classList.add("jv-square");
    return () => document.documentElement.classList.remove("jv-square");
  }, []);

  useEffect(() => { setMenu(false); }, [loc.pathname]);
  useEffect(() => {
    if (!menu) return;
    const h = (e) => { if (!e.target.closest(".newwrap")) setMenu(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [menu]);

  const dropTab = loc.pathname.startsWith("/events");
  const unread = messages.filter((m) => m.from_client && !m.read).length;
  const overdue = invoices.filter((i) => invState(i).k === "Overdue").length;
  const open = (kind, pre) => { setMenu(false); setModal({ kind, pre }); };
  const onSearch = (v) => {
    setQ(v);
    if (v && !["/clients", "/projects", "/money", "/galleries"].includes(loc.pathname)) nav("/projects");
  };

  return (
    <UiCtx.Provider value={{ q, setQ, open, openProject, setOpenProject, openAsk: () => setAsk(true), setOpenInvoice: (id) => { setSendFirst(false); setOpenInvoice(id); }, sendInvoice: (id) => { setSendFirst(true); setOpenInvoice(id); }, setOpenGallery, plan, setPlan, isAdmin, openUpgrade: () => setUpgrade(true) }}>
      {dropTab ? (
        // Event Drop opens in its own tab: just Event Drop here, with one way back to the rest of the studio
        <div className="ed-tab">
          <header className="ed-tab-bar">
            <div className="brand"><Mark dot="#261433" /><b>{tx("jovita")}</b><span className="ed-tab-name">{tx("Event Drop")}</span></div>
            <span className="spacer" />
            <button type="button" className="mode-btn" onClick={flipMode} aria-label={tx("Switch bright or dark mode")}>
              <Icon name={mode === "dark" ? "moon" : "today"} />{mode === "dark" ? tx("Dark") : tx("Bright")}
            </button>
            <Link className="btn" to="/">{tx("Back to studio")}</Link>
          </header>
          <main className="main ed-tab-main">{children}</main>
        </div>
      ) : (
      <div className="app">
        <aside className="side">
          <div className="brand"><Mark dot="#261433" /><b>{tx("jovita")}</b></div>
          <p className="studio">{studio.name}</p>
          <PlanBadge plan={plan} onOpen={() => setUpgrade(true)} />
          <nav className="nav" aria-label={tx("Main")}>
            {NAV.filter(([to]) => to !== "/events" || showDrop).map(([to, label, icon]) => to === "/events" ? (
              // Event Drop opens in its own tab, so the event and drop pages can stay open beside the rest of Jovita
              <a key={to} href={to} target="_blank" rel="noopener" className={location.pathname.startsWith("/events") ? "active" : ""}>
                <Icon name={icon} /><span>{tx(label)}</span>
              </a>
            ) : (
              <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
                <Icon name={icon} /><span>{tx(label)}</span>
                {to === "/inbox" && unread > 0 && <span className="badge">{unread}</span>}
                {to === "/money" && overdue > 0 && <span className="badge">{overdue}</span>}
              </NavLink>
            ))}
          </nav>
          <div className="side-foot">
            <SideStorage plan={plan} refresh={loc.pathname} />
            <div className="side-row">
              <Link className="side-link" to="/spotlight"><Icon name="star" />{tx("Spotlight")}</Link>
              <LangSwitch compact onPick={(l) => { const p = langPatch(studio, l); updateStudio(p).then(() => p.home_currency && setTimeout(() => toast(tx("Prices now show in {cur}. You can change this in Settings.", { cur: p.home_currency })), 60)).catch(() => {}); }} />
            </div>
            {isAdmin && <a className="side-link" href="/admin/"><Icon name="settings" />{tx("Jovita HQ")}</a>}
            <div className="me-card">
              <StudioLogo studio={studio} className="av" />
              <div><b>{studio.owner_first_name || studio.name}</b><span>{studio.name}</span></div>
            </div>
            <button type="button" className="side-out" onClick={() => supabase.auth.signOut({ scope: "local" })}><Icon name="logout" />{tx("Sign out")}</button>
          </div>
        </aside>
        <main className="main">
          <div className="topbar">
            <label className="search" htmlFor="gsearch"><Icon name="search" />
              <input id="gsearch" placeholder={tx("Search clients, projects, invoices")} value={q} onChange={(e) => onSearch(e.target.value)} autoComplete="off" />
            </label>
            <span className="spacer" />
            <button type="button" className="mode-btn" onClick={flipMode} aria-label={tx("Switch bright or dark mode")}>
              <Icon name={mode === "dark" ? "moon" : "today"} />{mode === "dark" ? tx("Dark") : tx("Bright")}
            </button>
            <div className="newwrap">
              <button type="button" className="btn btn-joy" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="plus" />{tx("New")}</button>
              {menu && (
                <div className="menu" role="menu">
                  <button type="button" onClick={() => open("project")}><Icon name="folder" />{tx("Project")}</button>
                  <button type="button" onClick={() => open("client")}><Icon name="users" />{tx("Client")}</button>
                  <button type="button" onClick={() => open("invoice")}><Icon name="receipt" />{tx("Invoice")}</button>
                  <button type="button" onClick={() => open("quote")}><Icon name="file" />{tx("Quote")}</button>
                  <button type="button" onClick={() => open("session")}><Icon name="calendar" />{tx("Session type")}</button>
                  <button type="button" onClick={() => { setMenu(false); nav("/money?tab=expenses&add=1"); }}><Icon name="chart" />{tx("Expense")}</button>
                  <button type="button" onClick={() => { setMenu(false); nav("/settings?tab=templates"); }}><Icon name="file" />{tx("Template")}</button>
                </div>
              )}
            </div>
          </div>
          {news.map((a) => (
            <div key={a.id} className={`news news-${a.level}`} role="status">
              <Mark dot="#261433" style={{ width: 14, height: 20, flex: "none" }} />
              <div style={{ flex: 1, minWidth: 0 }}><b>{a.title}</b>{a.body && <span> · {a.body}</span>}{a.link && <> · <a href={a.link} target="_blank" rel="noreferrer">{tx("Learn more")}</a></>}</div>
              <button type="button" className="x" onClick={() => hideNews(a.id)} aria-label={tx("Dismiss")}><Icon name="x" /></button>
            </div>
          ))}
          {children}
        </main>
      </div>
      )}
      {modal?.kind === "client" && <ClientForm onClose={() => setModal(null)} />}
      {modal?.kind === "project" && <ProjectForm pre={modal.pre} onClose={() => setModal(null)} onCreated={(p) => { setModal(null); nav("/projects"); setOpenProject(p.id); }} />}
      {(modal?.kind === "invoice" || modal?.kind === "quote") && <InvoiceForm pre={modal.pre} kind={modal.kind} onClose={() => setModal(null)} onCreated={(iid) => { setModal(null); setOpenInvoice(iid); }} />}
      {openInvoice && <InvoiceEditor key={openInvoice} id={openInvoice} startSend={sendFirst} onClose={() => { setOpenInvoice(null); setSendFirst(false); }} />}
      {openGallery && <GalleryEditor key={openGallery} id={openGallery} onClose={() => setOpenGallery(null)} />}
      {modal?.kind === "session" && <SessionForm onClose={() => setModal(null)} />}
      {!ask && !dropTab && (
        <button type="button" className="ask-pill" onClick={() => setAsk(true)}><AskIcon state="typing" />{tx("Ask Jovita")}</button>
      )}
      {ask && <AskJovita onClose={() => setAsk(false)} />}
      {!dropTab && <Reminders />}
      {upgrade && <UpgradeSheet plan={plan} onPlan={setPlan} onClose={() => setUpgrade(false)} />}
      <PaidMoment onReceipt={(p) => { const i = invoices.find((x) => x.id === p.invoiceId); return i ? invoiceAction(i, "receipt") : false; }} />
      {openProject && !modal && <ProjectDrawer id={openProject} onClose={() => setOpenProject(null)} onNewInvoice={(pid) => setModal({ kind: "invoice", pre: pid })} />}
    </UiCtx.Provider>
  );
}
