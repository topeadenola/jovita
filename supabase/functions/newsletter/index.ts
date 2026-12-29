// Newsletter (update 53): the engine behind HQ › Emails.
//
// For HQ (needs an admin's sign-in, checked with is_admin on every call), POST { action }:
//   test  → sends the email to the signed-in admin's own address, nobody else
//   send  → saves it, lines everyone up, sends the first `limit` (100 at most)
//   more  → sends the next `limit` of one already started
// For the clock (update 57): tick → sends the scheduled email whose time has come. It takes no instructions, so it needs no sign-in.
// For the people who got it (reached through app.getjovita.com/n/…, see worker/app.js):
//   GET  ?open=<person>                → counts an open, returns a 1×1 picture
//   GET  ?click=<person>&u=<url>&s=<sig> → counts a click, then goes to the link. Only links we signed; anything else goes home.
//   POST ?unsubscribe=<person>         → never emailed a newsletter again
// For Resend (optional, needs RESEND_WEBHOOK_SECRET): POST with svix-* headers → delivered, bounced, spam report.
//
// Secrets: RESEND_API_KEY (already set), RESEND_WEBHOOK_SECRET (optional). Newsletters never fall back to Brevo.
// Deploy with verify_jwt off: people opening an email have no Supabase login. HQ's actions check the login themselves.

import { build, isWeb, problem } from "./build.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const HOME = "https://getjovita.com";
const LINKS = "https://app.getjovita.com/n";
const FROM = "Tope from Jovita <hello@getjovita.com>";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = new TextEncoder();
const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));

async function db(path: string, init: RequestInit = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, apikey: key, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`db ${path.split("?")[0]} ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const rpc = (fn: string, args: unknown) => db(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

async function hmac(key: Uint8Array, text: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return d === 0; };
const sign = async (person: string, url: string) => [...(await hmac(enc.encode(env("SUPABASE_SERVICE_ROLE_KEY")), `newsletter-link|${person}|${url}`))].slice(0, 12).map((x) => x.toString(16).padStart(2, "0")).join("");

// The signed-in admin, or null
async function admin(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const h = { Authorization: auth, apikey: env("SUPABASE_ANON_KEY"), "Content-Type": "application/json" };
  const [ok, who] = await Promise.all([
    fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/is_admin`, { method: "POST", headers: h, body: "{}" }).then((r) => (r.ok ? r.json() : false)),
    fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: h }).then((r) => (r.ok ? r.json() : null)),
  ]);
  return ok === true && who?.id && who?.email ? { id: who.id as string, email: who.email as string, first: String(who.user_metadata?.first_name || "Tope") } : null;
}

async function resend(path: string, body: unknown, idem?: string) {
  const r = await fetch(`https://api.resend.com/${path}`, { method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: b, error: String(b?.message || `Resend said ${r.status}`) };
}

async function sendNext(letter: any, limit: number) {
  const people: { id: string; email: string; first_name: string }[] = await rpc("newsletter_claim", { p_id: letter.id, p_limit: limit });
  if (!people.length) return { sent: 0 };
  const emails = [];
  for (const p of people) {
    // Links are signed ahead of building, because signing is async
    const sigs = new Map<string, string>();
    build(letter, letter.audience, p.first_name, { click: (u) => { sigs.set(u, ""); return u; }, unsub: "", pixel: "" });
    for (const u of sigs.keys()) sigs.set(u, await sign(p.id, u));
    const m = build(letter, letter.audience, p.first_name, { click: (u) => `${LINKS}/c/${p.id}?s=${sigs.get(u)}&u=${encodeURIComponent(u)}`, unsub: `${LINKS}/u/${p.id}`, pixel: `${LINKS}/o/${p.id}` });
    emails.push({ from: FROM, to: [p.email], reply_to: "hello@getjovita.com", ...m, headers: { "List-Unsubscribe": `<${LINKS}/u/${p.id}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
  }
  const ids = `(${people.map((p) => p.id).join(",")})`;
  const now = new Date().toISOString();
  // Marked as sent first, so an open that arrives straight away counts
  await db(`newsletter_people?id=in.${ids}`, { method: "PATCH", body: JSON.stringify({ sent_at: now }) });
  const r = await resend("emails/batch", emails, `newsletter-${people[0].id}-${people.length}`);
  if (!r.ok) {
    // Refused as a whole, so nobody got it: put them back in line
    if (r.status < 500) await db(`newsletter_people?id=in.${ids}`, { method: "PATCH", body: JSON.stringify({ status: "waiting", sent_at: null }) });
    throw new Error(r.error);
  }
  const list: { id: string }[] = r.body?.data || [];
  await db(`newsletter_people?id=in.${ids}`, { method: "PATCH", body: JSON.stringify({ status: "sent" }) });
  await Promise.all(people.map((p, i) => list[i]?.id && db(`newsletter_people?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ resend_id: list[i].id }) })));
  return { sent: people.length };
}

// A scheduled email: 20 first, then the rest, up to 80 in any 24 hours. Stops if too many of the first ones bounce.
async function tick() {
  const s = await rpc("newsletter_due", {});
  if (!s) return;
  const next = (problem = "") => rpc("newsletter_next", { p_id: s.id, p_problem: problem });
  const wrong = problem(s, s.audience, true);
  if (wrong) return await next(wrong);
  if (s.bad >= 4 && s.bad * 5 >= s.sent) return await next(`HQ stopped after ${s.sent} because ${s.bad} bounced. Too many bounces can send Jovita's emails to spam.`);
  if (s.room < 1) return await next();
  const id = await rpc("newsletter_start", { p_id: s.id });
  if (!id) return; // stopped in HQ a moment ago
  try { await sendNext({ ...s, id }, Math.min(s.sent ? 100 : 20, s.room)); await next(); }
  catch (e) { const m = String((e as Error)?.message || e); console.error(m); await next(m.startsWith("db ") ? "Something went wrong while sending. Use Send to the next people under Sent." : m); }
}

async function webhook(req: Request) {
  const secret = env("RESEND_WEBHOOK_SECRET"), id = req.headers.get("svix-id") || "", ts = req.headers.get("svix-timestamp") || "", raw = await req.text();
  if (!secret || !id || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return json({ error: "no" }, 401);
  const key = Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (c) => c.charCodeAt(0));
  const mine = btoa(String.fromCharCode(...(await hmac(key, `${id}.${ts}.${raw}`))));
  if (!(req.headers.get("svix-signature") || "").split(" ").some((s) => s.startsWith("v1,") && same(s.slice(3), mine))) return json({ error: "no" }, 401);
  const e = JSON.parse(raw), mail = String(e?.data?.email_id || "");
  const status = ({ "email.delivered": "delivered", "email.bounced": "bounced", "email.complained": "complained", "email.failed": "failed" } as Record<string, string>)[e?.type];
  if (!status || !UUID.test(mail)) return json({ ok: true });
  // "Delivered" never overwrites a bounce or a spam report
  const rows = await db(`newsletter_people?resend_id=eq.${mail}${status === "delivered" ? "&status=eq.sent" : ""}`, { method: "PATCH", body: JSON.stringify({ status }) });
  if (rows?.length && status === "complained") await rpc("newsletter_mark", { p_person: rows[0].id, p_kind: "unsubscribe" });
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const q = new URL(req.url).searchParams;
  try {
    if (req.method === "GET") {
      const open = q.get("open"), click = q.get("click");
      if (open !== null) {
        if (UUID.test(open)) await rpc("newsletter_mark", { p_person: open, p_kind: "open" }).catch((e) => console.error(String(e)));
        return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0" } });
      }
      if (click !== null) {
        const u = q.get("u") || "";
        const good = UUID.test(click) && isWeb(u) && same(q.get("s") || "", await sign(click, u));
        if (good) await rpc("newsletter_mark", { p_person: click, p_kind: "click", p_link: u }).catch((e) => console.error(String(e)));
        return new Response(null, { status: 302, headers: { Location: good ? u : HOME, "Cache-Control": "no-store" } });
      }
      return json({ error: "Not found" }, 404);
    }
    if (req.method !== "POST") return json({ error: "Not allowed" }, 405);
    const un = q.get("unsubscribe");
    if (un !== null) { if (!UUID.test(un)) return json({ error: "Not found" }, 404); await rpc("newsletter_mark", { p_person: un, p_kind: "unsubscribe" }); return json({ ok: true }); }
    if (req.headers.get("svix-id")) return await webhook(req);

    const b = await req.json().catch(() => ({}));
    if (b?.action === "tick") { await tick(); return json({ ok: true }); }
    const me = await admin(req);
    if (!me) return json({ error: "Sign in to HQ again." }, 401);
    if (!env("RESEND_API_KEY")) return json({ error: "Email isn't set up (no RESEND_API_KEY)." }, 500);
    const limit = Math.min(100, Math.max(1, Math.floor(Number(b.limit) || 0)));
    if (b.action === "more") {
      if (!UUID.test(String(b.id))) return json({ error: "Not found" }, 404);
      const [letter] = await db(`newsletters?id=eq.${b.id}&select=*`);
      return letter ? json(await sendNext(letter, limit)) : json({ error: "Not found" }, 404);
    }
    const letter = { subject: String(b.subject || ""), preview: String(b.preview || ""), body: String(b.body || ""), design: String(b.design || ""), audience: String(b.audience || "all"), button_text: String(b.button_text || "").trim(), button_url: String(b.button_url || "").trim() };
    const wrong = problem(letter, letter.audience, b.action === "send");
    if (wrong) return json({ error: wrong }, 400);
    if (b.action === "test") {
      const m = build(letter, letter.audience, me.first, { click: (u) => u, unsub: HOME, pixel: "" });
      const r = await resend("emails", { from: FROM, to: [me.email], reply_to: "hello@getjovita.com", ...m, subject: `[TEST] ${m.subject}` });
      return r.ok ? json({ ok: true, to: me.email }) : json({ error: r.error }, 502);
    }
    if (b.action === "send") {
      const id = await rpc("newsletter_create", { p: letter, p_by: me.id });
      return json({ id, ...(await sendNext({ ...letter, id }, limit)) });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(String(e));
    return json({ error: String((e as Error)?.message || e).startsWith("db ") ? "Something went wrong. Please try again." : (e as Error).message }, 500);
  }
});
