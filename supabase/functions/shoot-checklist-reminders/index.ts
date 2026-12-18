// Shoot checklist reminders from Jo (update 43). Runs every hour (pg_cron → this function).
//
// For each studio with reminders on, in the studio's own time zone (studios.checklist_tz):
//   - from 6 pm the day before a shoot: "Tomorrow's shoot: these things are still unticked"
//   - from 7 am to noon on the day, if anything is still open: one gentle nudge
// Each is sent once per shoot date: the checklist row is claimed first (eve_sent_for / morning_sent_for), so a retry or
// an extra run never sends twice. Safe to call any time, so it needs no secret (like renewal-reminders).
// Sent with the same sender as Event Drop: Resend when RESEND_API_KEY is set, otherwise (or if it fails) Brevo.
//
// Secrets: RESEND_API_KEY and/or BREVO_API_KEY (already set for Jovita). Provided automatically: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// Deploy with verify_jwt off (pg_cron calls it without a login): supabase functions deploy shoot-checklist-reminders --no-verify-jwt

import { type Booking, type Checklist, type Project, checklistDay, localNow, openItems, whichReminder } from "./logic.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const APP_URL = env("APP_URL") || "https://app.getjovita.com";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SB = () => env("SUPABASE_URL");
const headers = () => ({ Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Accept: "application/json", "Content-Type": "application/json" });
async function get(path: string) {
  const r = await fetch(`${SB()}/rest/v1/${path}`, { headers: headers() });
  if (!r.ok) throw new Error(`Database: ${(await r.text()).slice(0, 160)}`);
  return await r.json();
}
// Claim one reminder: only succeeds if it hasn't gone out for this shoot date yet
async function claim(id: string, col: "eve_sent_for" | "morning_sent_for", day: string) {
  const r = await fetch(`${SB()}/rest/v1/shoot_checklists?id=eq.${id}&or=(${col}.is.null,${col}.neq.${day})`, {
    method: "PATCH", headers: { ...headers(), Prefer: "return=representation" }, body: JSON.stringify({ [col]: day }),
  });
  return r.ok && (await r.json()).length > 0;
}
async function unclaim(id: string, col: string) {
  await fetch(`${SB()}/rest/v1/shoot_checklists?id=eq.${id}`, { method: "PATCH", headers: headers(), body: JSON.stringify({ [col]: null }) }).catch(() => {});
}

// The same sender as Event Drop: Resend first when it's set up, Brevo otherwise or if Resend fails
async function mail(to: { email: string; name?: string }, subject: string, html: string) {
  const sender = { email: "hello@getjovita.com", name: "Jo from Jovita" };
  if (env("RESEND_API_KEY")) {
    try {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: `${sender.name} <${sender.email}>`, to: [to.email], subject, html }) });
      if (r.ok) return;
    } catch { /* try Brevo */ }
  }
  const key = env("BREVO_API_KEY") || env("BREVO");
  if (!key) throw new Error("Email isn't set up on the server (missing BREVO_API_KEY).");
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender, to: [to], subject, htmlContent: html }),
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j?.message || `Brevo error ${r.status}`); }
}

type Due = { kind: "eve" | "morning"; checklist: Checklist; project: Project | null; title: string; client: string; day: string; open: string[] };

function reminderEmail(firstName: string, due: Due[]) {
  const F = "Figtree,'Segoe UI',Helvetica,Arial,sans-serif", B = "'Bricolage Grotesque','Trebuchet MS',Arial,sans-serif";
  const morning = due.every((d) => d.kind === "morning");
  const items = due.reduce((n, d) => n + d.open.length, 0);
  const one = due.length === 1 ? due[0] : null;
  const subject = morning
    ? (one ? `Today's shoot: ${items} ${items === 1 ? "thing" : "things"} still to tick off` : `Today's shoots: ${items} things still to tick off`)
    : (one ? `Tomorrow: ${one.title || one.client || "your shoot"}, ${items} ${items === 1 ? "thing" : "things"} to tick off` : `Tomorrow's shoots: ${items} things to tick off`);
  const lead = morning
    ? `Shoot day! Just a gentle nudge: a few things on your checklist are still open.`
    : `You've got ${due.length === 1 ? "a shoot" : `${due.length} shoots`} tomorrow. Here's what's still unticked on your checklist, so nothing gets left behind.`;
  const blocks = due.map((d) => `<tr><td style="padding:0 0 18px">
<p style="margin:0 0 8px;font:700 17px/1.35 ${F};color:#261433">${esc([d.title, d.client].filter(Boolean).join(" · ") || "Your shoot")}</p>
<ul style="margin:0;padding:0 0 0 20px;font:400 16px/1.7 ${F};color:#261433">${d.open.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
</td></tr>`).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#F4EFFA">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4EFFA"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:0 8px 18px;font:800 22px/1 ${B};color:#261433">jovita</td></tr>
<tr><td style="background:#fff;border:1px solid #E4DCEE;border-radius:22px;padding:36px 36px 20px">
<p style="margin:0 0 10px;font:800 12px/1 ${F};letter-spacing:1.6px;text-transform:uppercase;color:#8F5A00">${morning ? "Shoot day" : "Shoot tomorrow"}</p>
<h1 style="margin:0 0 16px;font:800 28px/1.15 ${B};color:#261433">Hi ${esc(firstName)}, it's Jo</h1>
<p style="margin:0 0 22px;font:400 16px/1.6 ${F};color:#261433">${lead}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${blocks}</table>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="border-radius:12px;background:#261433"><a href="${APP_URL}/" style="display:inline-block;padding:15px 26px;font:700 16px/1 ${F};color:#fff;text-decoration:none">Tick them off in Jovita</a></td></tr></table>
<p style="margin:4px 0 16px;font:400 15px/1.6 ${F};color:#5E5069">${morning ? "Have a brilliant shoot." : "Have a great shoot tomorrow."}</p></td></tr>
<tr><td style="padding:18px 8px 0;font:400 12px/1.6 ${F};color:#5E5069">You're getting this because Jo's checklist reminders are on. Switch them off in the Shoot checklist card on your Jovita dashboard. Jovita · getjovita.com</td></tr></table></td></tr></table></body></html>`;
  return { subject, html };
}

Deno.serve(async () => {
  if (!env("SUPABASE_URL") || !env("SUPABASE_SERVICE_ROLE_KEY")) return json({ error: "Missing Supabase settings" }, 500);
  const now = new Date();
  let studios: any[] = [];
  try { studios = await get(`studios?select=id,owner_id,owner_first_name,checklist_tz,suspended&checklist_reminders=is.true`); }
  catch (e) { return json({ error: String((e as Error).message) }, 500); } // update 43 not run yet
  let emails = 0, shoots = 0;
  const failed: string[] = [];
  for (const s of studios) {
    if (s.suspended) continue;
    const local = localNow(now, s.checklist_tz);
    const lists: Checklist[] = await get(`shoot_checklists?studio_id=eq.${s.id}&select=id,project_id,title,shoot_date,items,eve_sent_for,morning_sent_for`).catch(() => []);
    if (!lists.length) continue;
    // Attached checklists follow their project (booked or shooting only); the rest use their own date
    const ids = [...new Set(lists.map((c) => c.project_id).filter((x): x is string => !!x && UUID.test(x)))];
    const projects: Project[] = ids.length ? await get(`projects?id=in.(${ids.join(",")})&stage=in.(booked,shooting)&select=id,title,stage,session_date,client_id`).catch(() => []) : [];
    const bookings: Booking[] = projects.length ? await get(`bookings?project_id=in.(${projects.map((p) => p.id).join(",")})&select=project_id,starts_at`).catch(() => []) : [];
    const due: Due[] = [];
    for (const c of lists) {
      const p = c.project_id ? projects.find((x) => x.id === c.project_id) || null : null;
      if (c.project_id && !p) continue; // its project is finished, not booked, or gone
      const day = checklistDay(c, p, bookings, local.zone);
      const kind = whichReminder(c, p, day, local);
      if (!kind) continue;
      if (!(await claim(c.id, kind === "eve" ? "eve_sent_for" : "morning_sent_for", day))) continue; // already sent (or another run got it)
      due.push({ kind, checklist: c, project: p, title: String(c.title || p?.title || "").trim(), client: "", day, open: openItems(c.items).map((x) => String(x.text)) });
    }
    if (!due.length) continue;
    const cids = [...new Set(due.map((d) => d.project?.client_id).filter((x): x is string => !!x && UUID.test(x)))];
    const clients: { id: string; name: string }[] = cids.length ? await get(`clients?id=in.(${cids.join(",")})&select=id,name`).catch(() => []) : [];
    due.forEach((d) => { const n = d.project ? clients.find((c) => c.id === d.project!.client_id)?.name : ""; d.client = n ? String(n).split(" ")[0] : ""; });
    try {
      const ur = await fetch(`${SB()}/auth/v1/admin/users/${s.owner_id}`, { headers: headers() });
      const owner = ur.ok ? await ur.json() : null;
      if (!owner?.email) throw new Error("No owner email");
      // The day-before ones and the morning ones go in separate emails, so each subject says the right thing
      for (const group of [due.filter((d) => d.kind === "eve"), due.filter((d) => d.kind === "morning")]) {
        if (!group.length) continue;
        const m = reminderEmail(String(s.owner_first_name || "there").split(" ")[0], group);
        await mail({ email: owner.email, name: s.owner_first_name || undefined }, m.subject, m.html);
        emails++; shoots += group.length;
      }
    } catch (e) {
      // Give the claim back so the next hourly run tries again
      console.error("checklist reminder failed", s.id, String((e as Error).message));
      failed.push(s.id);
      for (const d of due) await unclaim(d.checklist.id, d.kind === "eve" ? "eve_sent_for" : "morning_sent_for");
    }
  }
  return json({ ok: true, studios: studios.length, emails, shoots, failed: failed.length });
});
