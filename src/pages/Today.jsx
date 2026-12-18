import { useState } from "react";
import { Card as SpotCard, usePosts } from "./Spotlight";
import { Link } from "react-router-dom";
import { useData } from "../lib/data";
import { useActions } from "../lib/actions";
import { useUi } from "../components/Shell";
import Icon from "../components/Icon";
import { Avatar, useToast } from "../components/ui";
import { ago, balanceOf, daysFrom, dom, dow, fday, first, ftime, invState, money, short, totalLine, totalsBy } from "../lib/format";
import { lastMonths, summary } from "../lib/accounting";
import { locale } from "../lib/i18n";
import { loadSampleData } from "../lib/sample";
import { tx, txn } from "../lib/i18n";
import { ChecklistCard, ChecklistNudge } from "../components/ShootChecklist";

// A note for the month: last month's result, a goal for this one built from the studio's own numbers, and a line to keep going.
// Changes every month; the studio can hide it until next month.
const LINES = [
  "Every booking starts with one message. Send it today.",
  "Your work is worth your full price. Quote it with confidence.",
  "Past clients are your warmest leads. Check in with one this week.",
  "Small steps every day beat a big push once a month.",
  "A gallery delivered on time is your best advert.",
  "Ask happy clients for a review. It's the easiest marketing you'll do.",
  "Busy months are built in quiet weeks. Plan your next shoot now.",
  "Raise one package by a little. Most clients won't blink.",
  "Follow up on that quote. People are busy, not saying no.",
  "Show your best work this month, not just your latest.",
  "Collect what you're owed. You earned it.",
  "Your next big client is one referral away. Make it easy to refer you.",
];
const nice = (x) => { if (!(x > 0)) return 0; const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(x)) - 1)); return Math.round(x / p) * p; };
function MonthNote({ data, home }) {
  const now = new Date();
  const key = `jv-month-note-${now.getFullYear()}-${now.getMonth()}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  if (hidden) return null;
  const monthName = (d) => new Intl.DateTimeFormat(locale(), { month: "long" }).format(d);
  const lastDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const last = summary(data, "last", home), cur = summary(data, "month", home);
  const hist = lastMonths(data, home, 7, now).slice(0, 6); // the 6 months before this one
  const best = Math.max(0, ...hist.map((m) => m.income));
  const paid = last.incomeRows.length ? last.income / last.incomeRows.length : 0;
  const avg = paid || (data.invoices.filter((i) => i.currency === home && i.kind !== "quote").reduce((a, i, _, l) => a + Number(i.amount || 0) / l.length, 0));
  const goal = Math.max(best, last.income) > 0 ? nice(Math.max(best, last.income) * 1.1) : 0;
  const left = Math.max(0, goal - cur.income);
  const jobs = avg > 0 ? Math.max(1, Math.ceil(left / avg)) : 0;
  const line = tx(LINES[(now.getFullYear() * 12 + now.getMonth()) % LINES.length]);
  const pct = goal ? Math.min(100, Math.round((cur.income / goal) * 100)) : 0;
  const msg = !goal ? tx("New month, fresh start. One booked session this week gets {month} moving.", { month: monthName(now) })
    : left === 0 ? tx("You've already beaten your goal for {month}. Everything from here is a record.", { month: monthName(now) })
    : last.income > 0 ? (jobs && avg ? tx("You made {amount} in {last}. {n} more sessions at about {avg} would make {month} your best month yet.", { amount: money(last.income, home), last: monthName(lastDate), n: jobs, avg: money(nice(avg), home), month: monthName(now) })
        : tx("You made {amount} in {last}. Aim for {goal} in {month}.", { amount: money(last.income, home), last: monthName(lastDate), goal: money(goal, home), month: monthName(now) }))
    : tx("Your best recent month was {best}. Let's beat it in {month}.", { best: money(best, home), month: monthName(now) });
  return (
    <section className="card month-note">
      <div className="month-note-top">
        <p className="eyebrow">{tx("Your {month}", { month: monthName(now) })}</p>
        <button type="button" className="x" aria-label={tx("Hide until next month")} title={tx("Hide until next month")} onClick={() => { try { localStorage.setItem(key, "1"); } catch { /* fine */ } setHidden(true); }}><Icon name="x" /></button>
      </div>
      <b className="month-note-msg">{msg}</b>
      {goal > 0 && <div className="month-note-goal"><div className="month-note-bar"><span style={{ width: pct + "%" }} /></div>
        <span className="sub">{tx("{have} of {goal} goal", { have: money(cur.income, home), goal: money(goal, home) })}</span></div>}
      <p className="sub month-note-line">“{line}”</p>
    </section>
  );
}

export default function Today() {
  const { studio, clients, projects, invoices, bookings, galleries, messages, expenses, subscriptions, client, reload } = useData();
  const { projectAction, invoiceAction } = useActions();
  const { open, setOpenProject, setOpenInvoice } = useUi();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const h = new Date().getHours();
  const greet = h < 12 ? tx("Good morning") : h < 17 ? tx("Good afternoon") : tx("Good evening");

  if (!clients.length) {
    return (
      <>
        <div className="head"><div><p className="eyebrow">{tx("Welcome")}</p><h1 className="h-xl">{greet}, {String(studio.owner_first_name || "").split(" ")[0]}</h1>
          <p className="sub" style={{ marginTop: 6 }}>{tx("Let's set up")}{" "}{studio.name}{tx(". Add your first client, or explore with example data.")}</p></div></div>
        <div className="grid g-2">
          <section className="card stat hero" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 className="h-m">{tx("Add your first client")}</h2><p>{tx("Then create a project, send a contract and get paid, all from one link.")}</p>
            <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} onClick={() => open("client")}><Icon name="plus" />{tx("Add a client")}</button>
          </section>
          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 className="h-m">{tx("Explore with example data")}</h2><p className="sub">{tx(
            "We'll add 7 made-up clients with projects, invoices, bookings and galleries. You can delete them later."
          )}</p>
            <button className="btn btn-secondary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={async () => {
              setBusy(true);
              try { await loadSampleData(studio.id); await reload(); toast(tx("Example data added"), true); } catch (e) { toast(e.message); } finally { setBusy(false); }
            }}>{busy ? tx("Adding…") : tx("Load example data")}</button>
          </section>
          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 className="h-m">{tx("Check your templates")}</h2><p className="sub">{tx(
            "Your contract, model release, invoice packages and emails are ready to edit."
          )}</p>
            <Link className="btn btn-secondary" style={{ alignSelf: "flex-start" }} to="/settings?tab=templates"><Icon name="file" />{tx("Open templates")}</Link>
          </section>
        </div>
      </>
    );
  }

  const todos = [];
  invoices.forEach((i) => {
    const st = invState(i);
    if (st.k === "Overdue") todos.push({ tone: "danger", pill: "Overdue", icon: "wallet", title: txn(st.late, "{name}'s invoice ({amount}) is {n} day late", "{name}'s invoice ({amount}) is {n} days late", { name: first(client(i.client_id).name), amount: short(i.amount, i.currency) }), sub: tx("Invoice #{number} · {label}", { number: i.number, label: i.label }), btn: tx("Send a nudge"), run: () => invoiceAction(i, "nudge") });
    // The client opened it in the last 3 days (and hasn't paid yet)
    if (i.viewed_at && i.status === "sent" && st.k !== "Overdue" && (Date.now() - new Date(i.viewed_at)) < 3 * 864e5)
      todos.push({ tone: "info", pill: "Viewed", icon: "eye", title: i.kind === "quote" ? tx("{name} opened your quote ({amount})", { name: first(client(i.client_id).name), amount: short(i.amount, i.currency) }) : tx("{name} opened invoice #{number}", { name: first(client(i.client_id).name), number: i.number }),
        sub: tx("{when} · {label}", { when: ago(i.viewed_at), label: i.label }), btn: tx("Open"), run: () => setOpenInvoice(i.id) });
    if (st.k === "Check payment") todos.push({ tone: "info", pill: "Check payment", icon: "wallet", title: tx("{name} says they've paid {amount}", { name: first(client(i.client_id).name), amount: short(i.amount, i.currency) }), sub: tx("Invoice #{number} · check your account", { number: i.number }), btn: tx("Mark paid"), run: () => invoiceAction(i, "markpaid") });
  });
  projects.forEach((p) => {
    const c = client(p.client_id);
    const sentQuote = p.stage === "inquiry" && invoices.some((i) => i.project_id === p.id && i.kind === "quote" && i.status === "sent");
    if (sentQuote) { /* waiting for the client to accept */ }
    else if (p.stage === "inquiry") todos.push({ tone: "info", pill: "New inquiry", icon: "chat", title: tx("{name} asked about {title}", { name: c.name, title: p.title.toLowerCase() }), sub: `${fday(p.session_date)} · ${c.city || ""}`, btn: tx("Send quote"), run: () => projectAction(p, "quote", { open: setOpenInvoice }) });
    else if (!p.contract_signed && p.contract_template_id !== null && p.stage !== "delivered") todos.push({ tone: "warning", pill: "Unsigned", icon: "file", title: tx("{name}'s contract isn't signed yet", { name: first(c.name) }), sub: `${p.title} · ${fday(p.session_date)}`, btn: tx("Share link"), run: () => projectAction(p, "contract") });
  });
  galleries.forEach((g) => {
    if (g.status === "delivered" && g.expires_on && daysFrom(g.expires_on) <= 10 && daysFrom(g.expires_on) >= 0)
      todos.push({ tone: "joy", pill: "Closing soon", icon: "image", title: tx("\"{title}\" closes in {n} days", { title: g.title, n: daysFrom(g.expires_on) }), sub: tx("{n} favourites · a good moment to offer prints", { n: g.favourites }), btn: tx("Open"), link: "/galleries" });
  });

  const home = studio.home_currency;
  const unpaid = invoices.filter((i) => i.status === "sent" && i.kind !== "quote");
  const owed = totalLine(totalsBy(unpaid.map((i) => ({ ...i, amount: balanceOf(i) }))), home);
  const overdue = unpaid.filter((i) => invState(i).k === "Overdue").length;
  const month = summary({ invoices, expenses: expenses || [], subscriptions: subscriptions || [] }, "month", home);
  const upcoming = bookings.filter((b) => new Date(b.starts_at) >= new Date(new Date().toDateString())).sort((a, b) => (a.starts_at < b.starts_at ? -1 : 1));
  const week = upcoming.filter((b) => daysFrom(b.starts_at) <= 7);
  const recent = [...(messages || [])].filter((m) => m.from_client).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 3);
  const CH = { whatsapp: "WhatsApp", email: "Email", portal: "Portal" };

  return (
    <>
      <div className="head">
        <div><h1 className="h-xl">{greet}, {String(studio.owner_first_name || "").split(" ")[0]}</h1>
          <p className="sub" style={{ marginTop: 6, fontSize: 17 }}>{fday(new Date().toISOString())} · {todos.length ? txn(todos.length, "{n} thing needs you today", "{n} things need you today") : tx("You're all caught up. Enjoy the shoot!")}</p></div>
        <Link className="btn btn-secondary" to="/projects"><Icon name="folder" />{tx("Open pipeline")}</Link>
      </div>
      <ChecklistNudge />
      <MonthNote data={{ invoices, expenses: expenses || [], subscriptions: subscriptions || [] }} home={home} />
      <div className="grid g-4">
        <Link to="/money?tab=invoices" className="card stat hero" style={{ textDecoration: "none" }}><p className="label">{tx("Owed to you")}</p><p className="val num">{owed.main}</p>
          <p className="note">{txn(unpaid.length, "{n} invoice", "{n} invoices")}{overdue ? " · " + txn(overdue, "{n} late", "{n} late") : ""}{owed.others.startsWith("+") ? " · " + owed.others : ""}</p></Link>
        <div className="card stat"><p className="label">{tx("Paid this month")}</p><p className="val num">{money(month.income, home)}</p><p className="note">{txn(month.incomeRows.length, "{n} payment", "{n} payments")}</p></div>
        <div className="card stat"><p className="label">{tx("Profit this month")}</p><p className="val num">{money(month.profit, home)}</p><p className="note">{tx("After {amount} spent", { amount: money(month.spent, home) })}</p></div>
        <div className="card stat soft"><p className="label">{tx("Shoots this week")}</p><p className="val num">{week.length}</p><p className="note">{week[0] ? tx("Next: {first}, {fday}", {
          first: first(client(week[0].client_id).name),
          fday: fday(week[0].starts_at)
        }) : tx("Nothing booked")}</p></div>
      </div>
      <div className="split">
        <section className="card" aria-labelledby="needs" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 id="needs" className="h-m">{tx("Needs you today")}</h2>
          <div className="needs">
            {todos.length ? todos.map((t, ix) => (
              <div className="need" key={ix}>
                <span className={`pill p-${t.tone === "joy" ? "joy" : t.tone}`}>{tx(t.pill)}</span>
                <div className="todo-text"><b>{t.title}</b><span>{t.sub}</span></div>
                {t.link ? <Link className="btn btn-secondary btn-sm" to={t.link}>{t.btn}</Link>
                  : <button className={`btn btn-sm ${ix === 0 ? "btn-primary" : "btn-secondary"}`} onClick={t.run}>{t.btn}</button>}
              </div>
            )) : <p className="sub">{tx("Nothing waiting.")}</p>}
          </div>
        </section>
        <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="head"><h2 className="h-m">{tx("This week")}</h2><Link className="btn btn-ghost btn-sm" to="/bookings">{tx("See all")}</Link></div>
            {upcoming.slice(0, 4).map((b) => (
              <div className="week-row" key={b.id}>
                <span className="week-day">{dow(b.starts_at)}<b>{dom(b.starts_at)}</b></span>
                <div className="todo-text"><b>{first(client(b.client_id).name)} · {b.title}</b><span>{ftime(b.starts_at)}{client(b.client_id).city ? " · " + client(b.client_id).city : ""}</span></div>
                {b.project_id && <button className="btn btn-ghost btn-sm" onClick={() => setOpenProject(b.project_id)}>{tx("Open")}</button>}
              </div>
            ))}
            {!upcoming.length && <p className="sub">{tx("No sessions booked yet.")}</p>}
          </section>
          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="head"><h2 className="h-m">{tx("Inbox")}</h2><Link className="btn btn-ghost btn-sm" to="/inbox">{tx("Open")}</Link></div>
            {recent.map((m) => (
              <div className="mini-inbox" key={m.id}>
                <p><b>{client(m.client_id).name}</b> <span className="sub">{m.body}</span></p>
                <span className={`chan ch-${m.channel}`}>{tx(CH[m.channel] || m.channel)}</span>
              </div>
            ))}
            {!recent.length && <p className="sub">{tx("No messages yet. Clients can write to you from their portal.")}</p>}
          </section>
          <ChecklistCard />
        </div>
      </div>
      <SpotlightStrip />
    </>
  );
}

// The latest from Spotlight (Creative of the week, featured projects, stories), right on the dashboard
function SpotlightStrip() {
  const posts = usePosts();
  if (!posts?.length) return null;
  const week = posts.find((p) => p.kind === "creative_of_week");
  const top = (week ? [week, ...posts.filter((p) => p !== week)] : posts).slice(0, 4);
  return (
    <section className="card sp-today" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="head"><h2 className="h-m">{tx("Spotlight")}</h2><Link className="btn btn-ghost btn-sm" to="/spotlight">{tx("See all")}</Link></div>
      <div className="sp-grid">{top.map((p) => <SpotCard key={p.id} p={p} />)}</div>
    </section>
  );
}
