// WhatsApp (update 54): the engine behind HQ › WhatsApp. Talks straight to Meta's WhatsApp Cloud API.
//
// For HQ (needs an admin's sign-in, checked with is_admin on every call), POST { action }:
//   sync     → is the number connected, today's limit, and Meta's answer on each message
//   connect  → tells Meta where to send replies and delivery news (needs WHATSAPP_APP_SECRET)
//   approve  → sends a message to Meta for approval
//   test     → sends an approved message to one number, typed by the admin
//   send     → saves a broadcast, lines everyone up, sends the first `limit` (100 at most)
//   more     → sends the next `limit` of one already started
//   reply    → answers someone who wrote in the last 24 hours
// For the clock (update 56): tick → sends a scheduled broadcast whose time has come. It takes no instructions, so it needs no sign-in.
// For Meta: GET hub.challenge (setup check) and POST signed with X-Hub-Signature-256.
//
// Secrets: WHATSAPP_TOKEN, WHATSAPP_APP_SECRET. The two numbers below are ids, not secrets.
// Deploy with verify_jwt off: Meta has no Supabase login. HQ's actions check the login themselves.

import { fill, first, isStart, isStop, phone as clean, problem, toMeta, usesName } from "./words.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const APP = "1442802664595249", ACCOUNT = "1602381248319747", GRAPH = "https://graph.facebook.com/v25.0";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = new TextEncoder();
// Safe to show in HQ. Anything else becomes "Something went wrong".
class Plain extends Error {}

async function db(path: string, init: RequestInit = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, apikey: key, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`db ${path.split("?")[0]} ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const rpc = (fn: string, args: unknown) => db(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

async function hmac(key: string, text: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return d === 0; };
// Meta repeats this back during setup, so it's made from our own key instead of being one more secret to save
const verifyWord = async () => (await hmac(env("SUPABASE_SERVICE_ROLE_KEY"), "whatsapp-verify")).slice(0, 40);

async function admin(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const h = { Authorization: auth, apikey: env("SUPABASE_ANON_KEY"), "Content-Type": "application/json" };
  const [ok, who] = await Promise.all([
    fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/is_admin`, { method: "POST", headers: h, body: "{}" }).then((r) => (r.ok ? r.json() : false)),
    fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: h }).then((r) => (r.ok ? r.json() : null)),
  ]);
  return ok === true && who?.id ? { id: who.id as string, first: String(who.user_metadata?.first_name || "Tope") } : null;
}

async function meta(path: string, init: RequestInit = {}) {
  let r: Response;
  try { r = await fetch(`${GRAPH}/${path}`, { ...init, headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, ...(init.headers || {}) } }); }
  catch { return { ok: false, code: 0, status: 0, body: null as any, error: "Couldn't reach WhatsApp." }; }
  const b: any = await r.json().catch(() => ({})), e = b?.error;
  return { ok: r.ok && !e, code: Number(e?.code || 0), status: r.status, body: b, error: String(e?.error_user_msg || e?.error_data?.details || e?.message || `WhatsApp said ${r.status}`).slice(0, 300) };
}
const post = (path: string, body: unknown) => meta(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Trouble with the account, the key, the card or the speed, not with one person: stop and put people back in line
const STOPS: Record<number, string> = {
  190: "The WhatsApp key has stopped working. Make a new one in Meta and save it as WHATSAPP_TOKEN.", 10: "The WhatsApp key isn't allowed to do this. Make a new one in Meta for the Jovita account.", 200: "The WhatsApp key isn't allowed to do this. Make a new one in Meta for the Jovita account.",
  131042: "Meta couldn't charge the card. Check it in Meta's Billing Hub.", 131031: "Meta has locked this WhatsApp account. Open WhatsApp Manager to see why.", 368: "Meta has paused this account for a while. Open WhatsApp Manager to see why.",
  132001: "Meta can't find this message. It may still be waiting for approval.", 132015: "Meta has paused this message because people didn't like it. Write a new one.", 132016: "Meta has switched this message off. Write a new one.",
  4: "Meta asked us to slow down. Try again in an hour.", 80007: "Meta asked us to slow down. Try again in an hour.", 130429: "Meta asked us to slow down. Try again in a few minutes.", 131048: "Meta has slowed this number down because some messages were reported. Wait a day, then send to fewer people.", 133010: "The number isn't connected to WhatsApp yet.",
};

async function number() {
  const r = await meta(`${ACCOUNT}/phone_numbers?fields=id,display_phone_number,verified_name,status,name_status,quality_rating,whatsapp_business_manager_messaging_limit`);
  if (!r.ok) throw new Plain(STOPS[r.code] || r.error);
  const n = r.body?.data?.[0];
  if (!n) throw new Plain("There's no number on the Jovita WhatsApp account yet.");
  const t = String(n.whatsapp_business_manager_messaging_limit || "").toUpperCase();
  const m = t.match(/(\d+)(K)?/); // TIER_250, TIER_2K, TIER_UNLIMITED
  const limit = t.includes("UNLIMITED") ? 1000000 : m ? Number(m[1]) * (m[2] ? 1000 : 1) : 250;
  return { id: String(n.id), shown: String(n.display_phone_number || ""), name: String(n.verified_name || ""), status: String(n.status || ""), name_status: String(n.name_status || ""), quality: String(n.quality_rating || ""), limit };
}

type Template = { id: string; name: string; meta_name: string; meta_id: string | null; body: string; image: string; button_text: string; button_url: string; status: string; language?: string };
const template = async (id: unknown) => {
  const [t] = UUID.test(String(id)) ? await db(`wa_templates?id=eq.${id}&select=*`) : [];
  if (!t) throw new Plain("Choose a message first.");
  if (t.status !== "APPROVED") throw new Plain("Meta hasn't approved this message yet.");
  return t as Template;
};
// Meta refuses to send a message with a "Copy offer code" button unless the code goes along with each one. The button can
// also be added or changed in Meta, so read it as Meta has it now.
async function codeButton(t: Template) {
  const r = await meta(`${t.meta_id}?fields=components`);
  if (!r.ok) throw new Plain(STOPS[r.code] || r.error);
  const buttons: any[] = (r.body?.components || []).find((c: any) => c.type === "BUTTONS")?.buttons || [], i = buttons.findIndex((b) => b.type === "COPY_CODE");
  if (i < 0) return [];
  const code = String([buttons[i].example].flat()[0] || "").trim();
  if (!code) throw new Plain("Meta has a Copy code button on this message but no code. Add the code in WhatsApp Manager.");
  return [{ type: "button", sub_type: "copy_code", index: i, parameters: [{ type: "coupon_code", coupon_code: code }] }];
}
const payload = (t: Template, to: string, name: string, row: string, extra: unknown[]) => ({
  messaging_product: "whatsapp", to, type: "template", biz_opaque_callback_data: row,
  template: { name: t.meta_name, language: { code: t.language || "en" }, components: [
    ...(t.image ? [{ type: "header", parameters: [{ type: "image", image: { link: t.image } }] }] : []),
    ...(usesName(t.body) ? [{ type: "body", parameters: [{ type: "text", text: first(name, t.language) }] }] : []),
    ...extra,
  ] },
});

async function sendNext(broadcast: { id: string; template_id: string }, limit: number) {
  const t = await template(broadcast.template_id), n = await number(), extra = await codeButton(t); // before anyone is claimed
  const rows: { id: string; phone: string; name: string }[] = await rpc("wa_claim", { p_broadcast: broadcast.id, p_limit: limit, p_daily: n.limit });
  if (!rows.length) return { sent: 0, note: "Nobody was sent this. You've reached today's limit, or everyone on the list already has it." };
  let sent = 0, stop = "";
  const back: string[] = [];
  for (let i = 0; i < rows.length; i += 5) {
    const some = rows.slice(i, i + 5);
    if (stop) { back.push(...some.map((x) => x.id)); continue; }
    await Promise.all(some.map(async (p) => {
      const r = await post(`${n.id}/messages`, payload(t, p.phone, p.name, p.id, extra));
      if (r.ok) { sent++; await rpc("wa_mark", { p_id: p.id, p_wa: r.body?.messages?.[0]?.id || null, p_status: "sent" }).catch((e) => console.error(String(e))); return; }
      // Turned down before it left, so it's safe to put them back in line
      if (STOPS[r.code] && r.status && r.status < 500) { stop = STOPS[r.code]; back.push(p.id); return; }
      await rpc("wa_mark", { p_id: p.id, p_wa: null, p_status: "failed", p_error: r.error });
    }));
  }
  if (back.length) await db(`wa_messages?id=in.(${back.join(",")})`, { method: "PATCH", body: JSON.stringify({ status: "waiting", sent_at: null }) });
  if (stop && !sent) throw new Plain(stop);
  return { sent, failed: rows.length - sent - back.length, note: stop };
}

// Do replies (and STOP) really reach us? null when the app secret isn't saved.
const HOOK = () => `${env("SUPABASE_URL")}/functions/v1/whatsapp`;
async function repliesOn() {
  const secret = env("WHATSAPP_APP_SECRET");
  if (!secret) return null;
  const [a, b] = await Promise.all([meta(`${APP}/subscriptions`, { headers: { Authorization: `Bearer ${APP}|${secret}` } }), meta(`${ACCOUNT}/subscribed_apps`)]);
  return (a.body?.data || []).some((x: any) => x.object === "whatsapp_business_account" && x.active !== false && x.callback_url === HOOK()) && (b.body?.data || []).some((x: any) => String(x?.whatsapp_business_api_data?.id) === APP);
}
// Every message says "Reply STOP to opt out", so nothing goes to a list until that works
const needReplies = async () => { if (!(await repliesOn())) throw new Plain("Connect replies first, so STOP works. Then you can send to a list."); };

// A scheduled broadcast: a small first batch, then up to 100 a minute, stopping if the ones already sent aren't arriving
const FIRST = 20;
async function tick() {
  const s: { id: string; template_id: string; broadcast_id: string | null; sent: number; failed: number; left: number } | null = await rpc("wa_schedule_due", {});
  if (!s) return;
  const end = (status: string, note = "") => rpc("wa_schedule_end", { p_id: s.id, p_status: status, p_note: note });
  try {
    if (s.sent && s.failed * 2 >= s.sent) return await end("failed", `HQ stopped after ${s.sent} because ${s.failed} didn't arrive. Open See who for the reason.`);
    if (s.left < 1) return await end("done");
    const t = await template(s.template_id);
    await needReplies(); await number(); await codeButton(t); // anything wrong stops here, before anyone is lined up
    const id = s.broadcast_id || await rpc("wa_schedule_start", { p_id: s.id });
    if (!id) return; // stopped in HQ a moment ago
    const r = await sendNext({ id, template_id: t.id }, Math.min(s.sent ? 100 : FIRST, s.left)), done = r.sent + (r.failed || 0);
    await (r.note ? end("failed", r.note) : end(done >= s.left ? "done" : "sending"));
  } catch (e) {
    if (e instanceof Plain) return await end("failed", e.message);
    console.error(String(e)); // it tries again in 3 minutes, and nobody is messaged twice
  }
}

// Meta wants its own copy of the picture before it checks a message
async function picture(url: string) {
  if (!url.startsWith(`${env("SUPABASE_URL")}/storage/v1/object/public/spotlight/whatsapp/`)) throw new Plain("Add the picture again.");
  const r = await fetch(url), type = (r.headers.get("content-type") || "").split(";")[0], bytes = new Uint8Array(await r.arrayBuffer());
  if (!r.ok || !/^image\/(jpeg|png)$/.test(type) || bytes.length > 5e6) throw new Plain("The picture must be a JPG or PNG under 5 MB.");
  const s = await meta(`${APP}/uploads?file_name=picture&file_length=${bytes.length}&file_type=${encodeURIComponent(type)}`, { method: "POST" });
  if (!s.ok || !s.body?.id) throw new Plain(STOPS[s.code] || s.error);
  const u = await meta(String(s.body.id), { method: "POST", headers: { Authorization: `OAuth ${env("WHATSAPP_TOKEN")}`, file_offset: "0" }, body: bytes });
  if (!u.ok || !u.body?.h) throw new Plain(u.error);
  return String(u.body.h);
}

async function act(b: any, me: { id: string; first: string }) {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(b.limit) || 0)));
  if (b.action === "sync") {
    const n = await number();
    const [list, replies] = await Promise.all([meta(`${ACCOUNT}/message_templates?fields=name,status,rejected_reason&limit=200`), repliesOn()]);
    if (list.ok) for (const t of list.body?.data || []) if (/^[a-z0-9_]+$/.test(t.name)) await db(`wa_templates?meta_name=eq.${t.name}&status=neq.${t.status}`, { method: "PATCH", body: JSON.stringify({ status: t.status, reason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : "" }) });
    return { ...n, id: undefined, replies };
  }
  if (b.action === "connect") {
    const secret = env("WHATSAPP_APP_SECRET");
    if (!secret) throw new Plain("Save the app secret in Supabase as WHATSAPP_APP_SECRET first.");
    const q = new URLSearchParams({ object: "whatsapp_business_account", callback_url: HOOK(), verify_token: await verifyWord(), fields: "messages,message_template_status_update,user_preferences" });
    const r = await meta(`${APP}/subscriptions`, { method: "POST", headers: { Authorization: `Bearer ${APP}|${secret}`, "Content-Type": "application/x-www-form-urlencoded" }, body: q.toString() });
    if (!r.ok) throw new Plain(r.error);
    const s = await meta(`${ACCOUNT}/subscribed_apps`, { method: "POST" });
    if (!s.ok) throw new Plain(STOPS[s.code] || s.error);
    return { ok: true };
  }
  if (b.action === "approve") {
    const m = { name: String(b.name || "").trim().slice(0, 80), body: String(b.body || "").replace(/\r/g, "").trim(), image: String(b.image || ""), button_text: String(b.button_text || "").trim(), button_url: String(b.button_url || "").trim(), ...(b.offer_code ? { offer_code: String(b.offer_code).trim() } : {}), ...(b.language ? { language: b.language === "fr" ? "fr" : "en" } : {}) };
    const wrong = problem(m);
    if (wrong) throw new Plain(wrong);
    const id = UUID.test(String(b.id)) ? String(b.id) : ""; // a saved draft, or one Meta turned down
    if (id && !(await db(`wa_templates?id=eq.${id}&status=in.(DRAFT,REJECTED)&select=id`)).length) throw new Plain("Meta already has this message. Copy it to a new one.");
    const metaName = `jovita_${m.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40)}_${Date.now().toString(36)}`;
    const r = await post(`${ACCOUNT}/message_templates`, toMeta(m, metaName, m.image ? await picture(m.image) : ""));
    if (!r.ok) throw new Plain(STOPS[r.code] || r.error);
    await db(id ? `wa_templates?id=eq.${id}` : "wa_templates", { method: id ? "PATCH" : "POST", body: JSON.stringify({ ...m, meta_name: metaName, meta_id: String(r.body?.id || ""), status: String(r.body?.status || "PENDING"), ...(id ? { reason: "", ...(b.offer_code ? {} : { offer_code: "" }) } : {}) }) });
    return { ok: true, status: r.body?.status || "PENDING" };
  }
  if (b.action === "test") {
    const to = clean(String(b.phone || ""), "234");
    if (!to) throw new Plain("Type your number with its country code, like +234 803 123 4567.");
    const t = await template(b.template), n = await number(), extra = await codeButton(t), id = crypto.randomUUID();
    await db("wa_messages", { method: "POST", body: JSON.stringify({ id, phone: to, name: me.first, template: true, body: fill(t.body, me.first, t.language), status: "sending", sent_at: new Date().toISOString() }) });
    const r = await post(`${n.id}/messages`, payload(t, to, me.first, id, extra));
    await rpc("wa_mark", { p_id: id, p_wa: r.body?.messages?.[0]?.id || null, p_status: r.ok ? "sent" : "failed", p_error: r.ok ? "" : r.error });
    if (!r.ok) throw new Plain(STOPS[r.code] || r.error);
    return { ok: true, to: `+${to}` };
  }
  if (b.action === "send") {
    const t = await template(b.template);
    await needReplies(); await number(); await codeButton(t); // a broken key or number stops here, before anyone is lined up
    const id = await rpc("wa_broadcast_create", { p_template: t.id, p_list: String(b.list || ""), p_by: me.id });
    return { id, ...(await sendNext({ id, template_id: t.id }, limit)) };
  }
  if (b.action === "more") {
    const [x] = UUID.test(String(b.id)) ? await db(`wa_broadcasts?id=eq.${b.id}&select=id,template_id`) : [];
    if (!x) throw new Plain("Not found");
    await needReplies();
    return await sendNext(x, limit);
  }
  if (b.action === "reply") {
    const to = String(b.phone || ""), text = String(b.text || "").trim();
    if (!/^[1-9]\d{8,14}$/.test(to)) throw new Plain("Not found");
    if (!text || text.length > 4000) throw new Plain(text ? "That reply is too long." : "Write a reply first.");
    const [last] = await db(`wa_messages?phone=eq.${to}&incoming=eq.true&select=created_at,name&order=created_at.desc&limit=1`);
    if (!last || Date.now() - Date.parse(last.created_at) > 864e5) throw new Plain("It's been more than 24 hours since they wrote, so WhatsApp won't let you reply here.");
    const [out] = await db(`wa_optouts?phone=eq.${to}&select=phone`);
    if (out) throw new Plain("They replied STOP, so we don't message them.");
    const n = await number(), id = crypto.randomUUID();
    const r = await post(`${n.id}/messages`, { messaging_product: "whatsapp", to, type: "text", text: { body: text }, biz_opaque_callback_data: id });
    if (!r.ok) throw new Plain(STOPS[r.code] || r.error);
    await db("wa_messages", { method: "POST", body: JSON.stringify({ id, phone: to, name: last.name, body: text, status: "sent", sent_at: new Date().toISOString(), wa_id: r.body?.messages?.[0]?.id || null }) });
    return { ok: true };
  }
  throw new Plain("Unknown action");
}

const optOut = (p: string) => db("wa_optouts?on_conflict=phone", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ phone: p }) });
const KIND: Record<string, string> = { image: "Sent a picture", video: "Sent a video", audio: "Sent a voice note", document: "Sent a file", sticker: "Sent a sticker", location: "Sent a location", contacts: "Sent a contact" };

async function webhook(req: Request) {
  const secret = env("WHATSAPP_APP_SECRET"), raw = await req.text();
  if (!secret || !same(req.headers.get("x-hub-signature-256") || "", `sha256=${await hmac(secret, raw)}`)) return json({ error: "no" }, 401);
  const e = JSON.parse(raw);
  for (const entry of e?.entry || []) {
    if (String(entry?.id) !== ACCOUNT) continue; // Meta's test account and anything that isn't Jovita's
    for (const c of entry.changes || []) {
      const v = c.value || {};
      for (const s of v.statuses || []) {
        if (!["sent", "delivered", "read", "failed"].includes(s.status)) continue;
        const x = s.errors?.[0], id = UUID.test(String(s.biz_opaque_callback_data)) ? s.biz_opaque_callback_data : null;
        await rpc("wa_mark", { p_id: id, p_wa: String(s.id), p_status: s.status, p_error: String(x?.error_data?.details || x?.title || x?.message || "") });
      }
      for (const m of v.messages || []) {
        const from = String(m.from || ""), text = String(m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m[m.type]?.caption || KIND[m.type] || "").slice(0, 4000);
        if (!/^[1-9]\d{8,14}$/.test(from) || !text || m.type === "reaction") continue;
        if (isStop(text)) await optOut(from);
        else if (isStart(text)) await db(`wa_optouts?phone=eq.${from}`, { method: "DELETE" });
        const name = String((v.contacts || []).find((k: any) => String(k.wa_id) === from)?.profile?.name || "").slice(0, 80);
        await db("wa_messages?on_conflict=wa_id", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ phone: from, name, incoming: true, body: text, status: "received", wa_id: String(m.id) }) });
      }
      for (const p of v.user_preferences || []) if (/^[1-9]\d{8,14}$/.test(String(p.wa_id)) && p.value === "stop") await optOut(String(p.wa_id));
      if (c.field === "message_template_status_update" && /^\d+$/.test(String(v.message_template_id))) await db(`wa_templates?meta_id=eq.${v.message_template_id}`, { method: "PATCH", body: JSON.stringify({ status: String(v.event), reason: v.reason && v.reason !== "NONE" ? String(v.reason) : "" }) });
    }
  }
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method === "GET") {
      const q = new URL(req.url).searchParams;
      return q.get("hub.mode") === "subscribe" && same(q.get("hub.verify_token") || "", await verifyWord()) ? new Response((q.get("hub.challenge") || "").replace(/[^\w-]/g, ""), { headers: { "Content-Type": "text/plain" } }) : json({ error: "Not found" }, 404);
    }
    if (req.method !== "POST") return json({ error: "Not allowed" }, 405);
    if (req.headers.get("x-hub-signature-256")) return await webhook(req);
    const b = await req.json().catch(() => ({}));
    if (b.action === "tick") { await tick(); return json({ ok: true }); }
    const me = await admin(req);
    if (!me) return json({ error: "Sign in to HQ again." }, 401);
    if (!env("WHATSAPP_TOKEN")) return json({ error: "The WhatsApp key isn't saved yet (WHATSAPP_TOKEN)." }, 500);
    return json(await act(b, me));
  } catch (e) {
    if (e instanceof Plain) return json({ error: e.message }, 400);
    console.error(String(e));
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
