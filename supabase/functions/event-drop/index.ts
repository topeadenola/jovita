// Event Drop: guests get their own event photos by email.
//
// Guests (no login, they hold the event's QR token or their own photos token):
//   POST { action: "info", token }                                   → event name, studio, whether selfies work
//   POST { action: "join", token, first_name, channel, email | whatsapp, route, consent, consent_version } → { view_token, code }
//        consent_version: which consent wording the guest saw (e.g. "selfie-2026-12-18"), saved with the time and the event
//   POST { action: "selfie", guest, image }                           → indexes the face (image is base64 JPEG). The image is never saved.
//   POST { action: "mine", guest }                                    → the guest's photos (and the studio's promo, when filled in)
//   POST { action: "forget", guest }                                  → deletes the guest and their face data
//   POST { action: "order_prints", guest, items: [{ photo_id, qty }], note } → a print order for the studio (their own photos only)
// Editors (signed in, their own studio's events only):
//   POST { action: "match", photo_ids }        → links each photo to the guests in it (face match and guest codes in the picture), and flags blurry or eyes-closed shots
//   POST { action: "send", guest_ids }         → emails each guest their link now (email guests)
//   POST { action: "preview", guest_id }       → the email exactly as it would go out ({ to, subject, html }), without sending it
//   POST { action: "sent_whatsapp", guest_ids } → records that the editor sent the link on WhatsApp (and clears the selfie data)
//   POST { action: "to_gallery", drop_id, gallery_id, after? } → copies the event photos into a gallery, 40 at a time
//   POST { action: "delete_drop", drop_id }    → deletes the event, its files and its face data
//   POST { action: "join_editor", editor_token } → adds the signed-in user as an editor of that one event
//   POST { action: "sign_upload", drop_id, files: [{ ext, thumb }] } → upload links into the event's folder (owner or editor)
//   POST { action: "remove_photo", photo_id }  → deletes a dropped photo and its files (owner or editor)
// Plan: Event Drop is part of the Studio plan. Off Studio, an event already made keeps working until it ends; editors follow the owner's plan.
// Anyone (pg_cron every minute, and the drop page while it's open):
//   POST { action: "tick", drop_id? }          → sends links that are due, deletes face data that should go
//
// Privacy: a selfie image is never stored. Rekognition keeps the selfie's face data (not the picture) in a collection per event,
// deleted as soon as the guest's link is sent, or 24 hours after they signed up. Faces found in event photos are indexed only
// for the moment it takes to compare them with the guests' selfies, then deleted straight away.
//
// Secrets (Supabase → Edge Functions → Secrets): AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION (default eu-west-1, Ireland).
// Already set for Jovita: BREVO_API_KEY (email), R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (photos). Optional: RESEND_API_KEY, MEDIA_URL.
// Deploy with verify_jwt off (guests have no login): supabase functions deploy event-drop --no-verify-jwt

import { AwsClient } from "npm:aws4fetch@1.0.20";

const env = (k: string) => Deno.env.get(k) ?? "";
const APP_URL = env("APP_URL") || "https://app.getjovita.com";
const MEDIA_URL = env("MEDIA_URL") || "https://media.getjovita.com";
const BUCKET = env("R2_BUCKET") || "jovita-media";
const REGION = env("AWS_REGION") || "eu-west-1";
const FACES_ON = () => !!(env("AWS_ACCESS_KEY_ID") && env("AWS_SECRET_ACCESS_KEY"));
const SELFIE_HOURS = 24;
const STUDIO_ONLY = "Event Drop is part of the Studio plan";
const BLUR_BELOW = Number(env("BLUR_BELOW") || 20); // Rekognition face sharpness (0-100); below this the shot is flagged as blurry

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
const thumbPath = (p: string) => p.replace(/\.[^./]+$/, ".thumb.jpg");
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const why = (e: unknown) => String((e as Error)?.message || e).replace(/https?:\/\/\S+/g, "the service").slice(0, 200);

// ---------- database (service role; every editor action checks the studio first) ----------
const SB = () => env("SUPABASE_URL");
const svcHeaders = () => ({ Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, apikey: env("SUPABASE_SERVICE_ROLE_KEY"), "Content-Type": "application/json" });
async function q(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB()}/rest/v1/${path}`, { ...init, headers: { ...svcHeaders(), Prefer: "return=representation", ...(init.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`Database: ${t.slice(0, 160)}`);
  return t ? JSON.parse(t) : null;
}
const get = (path: string) => q(path);
const post = (table: string, body: unknown, extra: Record<string, string> = {}) => q(table, { method: "POST", body: JSON.stringify(body), headers: extra });
const patch = (path: string, body: unknown) => q(path, { method: "PATCH", body: JSON.stringify(body) });
const del = (path: string) => q(path, { method: "DELETE" });
// Studio plan, a Jovita admin's studio, or an event that hasn't ended yet after a downgrade (see update 40, Part 5b)
async function usable(dropId: string) {
  try { return (await q("rpc/event_drop_usable", { method: "POST", body: JSON.stringify({ p_drop: dropId }) })) === true; }
  catch { return true; } // before update 40 is run everywhere: don't lock people out
}
const inList = (ids: string[]) => `(${ids.join(",")})`;
async function count(path: string) {
  const r = await fetch(`${SB()}/rest/v1/${path}`, { method: "HEAD", headers: { ...svcHeaders(), Prefer: "count=exact" } });
  return Number((r.headers.get("content-range") || "").split("/")[1]) || 0;
}

// ---------- AWS Rekognition ----------
const rk = () => new AwsClient({ accessKeyId: env("AWS_ACCESS_KEY_ID"), secretAccessKey: env("AWS_SECRET_ACCESS_KEY"), region: REGION, service: "rekognition" });
async function rek(op: string, params: Record<string, unknown>) {
  const r = await rk().fetch(`https://rekognition.${REGION}.amazonaws.com/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `RekognitionService.${op}` },
    body: JSON.stringify(params),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j?.message || j?.Message || `Rekognition ${op} ${r.status}`) as Error & { code?: string }; e.code = String(j?.__type || "").split("#").pop(); throw e; }
  return j;
}
const collectionOf = (dropId: string) => `jovita-drop-${dropId}`;
async function ensureCollection(dropId: string) {
  try { await rek("CreateCollection", { CollectionId: collectionOf(dropId) }); }
  catch (e) { if ((e as { code?: string }).code !== "ResourceAlreadyExistsException") throw e; }
}
async function deleteFaces(dropId: string, ids: string[]) {
  if (!ids.length || !FACES_ON()) return;
  for (let i = 0; i < ids.length; i += 4000) {
    try { await rek("DeleteFaces", { CollectionId: collectionOf(dropId), FaceIds: ids.slice(i, i + 4000) }); }
    catch (e) { if ((e as { code?: string }).code !== "ResourceNotFoundException") throw e; }
  }
}
function b64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------- R2 (the photos) ----------
const r2 = () => new AwsClient({ accessKeyId: env("R2_ACCESS_KEY_ID"), secretAccessKey: env("R2_SECRET_ACCESS_KEY"), service: "s3", region: "auto" });
const objUrl = (p: string) => `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com/${BUCKET}/${enc(p)}`;
async function photoBytes(p: { path: string; has_thumb: boolean; bytes: number }) {
  // The light 1200px copy is plenty for faces and small enough for Rekognition (5 MB limit)
  const tries = p.has_thumb ? [thumbPath(p.path), p.path] : [p.path];
  for (const path of tries) {
    const r = await fetch(`${MEDIA_URL}/${enc(path)}`);
    if (r.ok) { const buf = await r.arrayBuffer(); if (buf.byteLength < 5 * 1024 * 1024) return buf; }
  }
  throw new Error("Couldn't read the photo (or it's over 5 MB without a preview copy)");
}

// ---------- email (Brevo, with Resend as a backup when it's set up) ----------
type Site = { name: string; slug?: string | null; custom_domain?: string | null; custom_domain_status?: string | null; logo_path?: string | null; plan?: string | null };
// The address guests' links use: the one the event's QR code points at (saved by the event page), else the studio's address
const linkBase = (d: { settings?: Record<string, unknown> }, s: Site) => {
  const b = String(d.settings?.link_base || "");
  return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(b) ? b : siteOf(s);
};
const siteOf = (s: Site) => s.custom_domain && s.custom_domain_status === "active" ? `https://${s.custom_domain}` : s.slug ? `https://${s.slug}.getjovita.com` : APP_URL;
async function mail(to: { email: string; name?: string }, subject: string, html: string, fromName: string) {
  const sender = { email: "hello@getjovita.com", name: fromName.replace(/[<>"]/g, "").slice(0, 60) || "Jovita" };
  if (env("RESEND_API_KEY")) {
    try {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: `${sender.name} <${sender.email}>`, to: [to.email], subject, html }) });
      if (r.ok) return;
    } catch { /* try Brevo */ }
  }
  const key = env("BREVO_API_KEY") || env("BREVO");
  if (!key) throw new Error("Email isn't set up on the server yet (missing BREVO_API_KEY).");
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender, to: [to], subject, htmlContent: html }),
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j?.message || `Brevo error ${r.status}`); }
}
// ---------- the studio's promo (Order prints + website), shown only when filled in ----------
// Saved on the event page: event_drops.settings.promo for one event, studios.event_promo for every event that has none of its own
// (update 41). An event with promo {} shows nothing, even when the studio has one. Links must be https://.
// prints: guests can order prints of their own photos from their photos page (update 42). An older prints_url counts as on.
type Promo = { prints: boolean; prints_price: string; website: string };
const httpsUrl = (v: unknown) => { const t = String(v ?? "").trim(); return /^https:\/\/[^\s"'<>]+\.[^\s"'<>]+$/i.test(t) && t.length <= 500 ? t : ""; };
function cleanPromo(v: unknown): Promo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const p = { prints: o.prints === true || !!httpsUrl(o.prints_url), prints_price: String(o.prints_price ?? "").replace(/\s+/g, " ").trim().slice(0, 40), website: httpsUrl(o.website) };
  return p.prints || p.website ? p : null;
}
async function promoFor(d: { settings?: Record<string, unknown> }, studioId: string) {
  if (d.settings?.promo !== undefined && d.settings?.promo !== null) return cleanPromo(d.settings.promo);
  try { const [s] = await get(`studios?id=eq.${studioId}&select=event_promo`); return cleanPromo(s?.event_promo); }
  catch { return null; } // update 41 not run yet: no studio-wide promo
}
function promoEmail(p: Promo | null, studio: string, link: string, F: string, B: string) {
  if (!p) return "";
  const btn = (href: string, label: string, main: boolean) => `<td style="padding:0 10px 10px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-radius:12px;${main ? "background:#261433" : "border:2px solid #261433"}"><a href="${esc(href)}" target="_blank" style="display:inline-block;padding:13px 22px;font:700 16px/1 ${F};color:${main ? "#FFFFFF" : "#261433"};text-decoration:none;border-radius:12px">${label}</a></td></tr></table></td>`;
  const prints = p.prints;
  const buttons = (prints ? btn(`${link}?prints=1`, "Order prints", true) : "") + (p.website ? btn(p.website, "Visit our website", !prints) : "");
  return `<tr><td style="padding:20px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#FFF4DC;border-radius:20px;padding:24px 28px">
<p style="margin:0 0 6px;font:800 20px/1.25 ${B};color:#261433">${prints ? "Love these? Get them printed." : `More from ${esc(studio)}`}</p>
<p style="margin:0 0 ${buttons ? 16 : 0}px;font:400 16px/1.55 ${F};color:#261433">${prints ? `${esc(studio)} can print your photos${p.prints_price ? `: <b>${esc(p.prints_price)}</b>` : ""}. Pick the ones you want on your photos page.` : `See more of ${esc(studio)}'s work.`}</p>
${buttons ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${buttons}</tr></table>` : ""}
</td></tr></table></td></tr>`;
}

function linkEmail(o: { first: string; event: string; studio: string; link: string; count: number; until: string; again: boolean; promo?: Promo | null }) {
  const F = "Figtree,'Segoe UI',Helvetica,Arial,sans-serif", B = "'Bricolage Grotesque','Trebuchet MS',Arial,sans-serif";
  const head = o.again ? `${esc(o.first)}, more photos are here.` : `${esc(o.first)}, your photos are here.`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body style="margin:0;padding:0;background:#FFFFFF"><div style="display:none;max-height:0;overflow:hidden;opacity:0">Your photos from ${esc(o.event)} are ready.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 0 24px;font:800 20px/1.2 ${B};color:#261433">${esc(o.studio)}</td></tr>
<tr><td style="border:2px solid #261433;border-radius:20px;padding:32px 28px">
<p style="margin:0 0 10px;font:700 16px/1.4 ${F};color:#5E5069">${esc(o.event)}</p>
<h1 style="margin:0 0 16px;font:800 30px/1.15 ${B};color:#261433">${head}</h1>
<p style="margin:0 0 24px;font:400 19px/1.55 ${F};color:#261433">${o.count === 1 ? "1 photo is" : `${o.count} photos are`} waiting for you. Tap the button to see and save them.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr><td style="border-radius:14px;background:#FFB320"><a href="${esc(o.link)}" target="_blank" style="display:inline-block;padding:18px 30px;font:700 19px/1 ${F};color:#261433;text-decoration:none;border-radius:14px">See my photos</a></td></tr></table>
<p style="margin:0;font:400 16px/1.55 ${F};color:#5E5069">${o.until ? `Available until ${esc(o.until)}. ` : ""}If you took a selfie, it has now been deleted.</p>
</td></tr>
${promoEmail(o.promo ?? null, o.studio, o.link, F, B)}
<tr><td style="padding:20px 4px 0;font:400 14px/1.6 ${F};color:#5E5069">Sent by ${esc(o.studio)} with Jovita. You're getting this because you asked for your photos at ${esc(o.event)}. If the button doesn't work, copy this link: ${esc(o.link)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: o.again ? `More photos from ${o.event}` : `${o.first}, your photos from ${o.event}`, html };
}

// The studio hears about a print order: who, how to reach them, which photos and how many
function orderEmail(o: { studio: string; event: string; name: string; contact: string; channel: string; items: { path: string; name: string; qty: number }[]; prints: number; price: string; note: string; link: string }) {
  const F = "Figtree,'Segoe UI',Helvetica,Arial,sans-serif", B = "'Bricolage Grotesque','Trebuchet MS',Arial,sans-serif";
  const rows = o.items.map((x) => `<tr><td style="padding:0 12px 12px 0;width:96px"><img src="${esc(`${MEDIA_URL}/${enc(thumbPath(x.path))}`)}" width="96" alt="" style="display:block;width:96px;border-radius:10px"></td><td style="padding:0 0 12px;font:400 16px/1.5 ${F};color:#261433"><b>${x.qty} ${x.qty === 1 ? "print" : "prints"}</b><br><span style="color:#5E5069">${esc(x.name || "Photo")}</span></td></tr>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FFFFFF"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="border:2px solid #261433;border-radius:20px;padding:28px">
<p style="margin:0 0 8px;font:700 16px/1.4 ${F};color:#5E5069">${esc(o.event)} · Event Drop</p>
<h1 style="margin:0 0 14px;font:800 26px/1.2 ${B};color:#261433">New print order from ${esc(o.name)}</h1>
<p style="margin:0 0 18px;font:400 17px/1.55 ${F};color:#261433">${o.prints} ${o.prints === 1 ? "print" : "prints"} of ${o.items.length} ${o.items.length === 1 ? "photo" : "photos"}. Contact ${esc(o.name)} ${o.channel === "whatsapp" ? "on WhatsApp" : "by email"} at <b>${esc(o.contact)}</b> to arrange payment and delivery.${o.price ? ` Your price shown to guests: ${esc(o.price)}.` : ""}</p>
${o.note ? `<p style="margin:0 0 18px;padding:14px 16px;background:#FFF4DC;border-radius:12px;font:400 16px/1.5 ${F};color:#261433"><b>Their note:</b> ${esc(o.note)}</p>` : ""}
<table role="presentation" cellpadding="0" cellspacing="0" border="0">${rows}</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0"><tr><td style="border-radius:14px;background:#FFB320"><a href="${esc(o.link)}" target="_blank" style="display:inline-block;padding:16px 26px;font:700 17px/1 ${F};color:#261433;text-decoration:none;border-radius:14px">See it on the event page</a></td></tr></table>
</td></tr>
<tr><td style="padding:16px 4px 0;font:400 13px/1.6 ${F};color:#5E5069">Sent by Jovita because a guest ordered prints from their photos page.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `Print order: ${o.name}, ${o.event}`, html };
}
// The studio's email for orders: their reply address, else the owner's login email
async function studioEmail(studioId: string) {
  const [s] = await get(`studios?id=eq.${studioId}&select=reply_email,owner_id`);
  if (s?.reply_email && /@/.test(s.reply_email)) return String(s.reply_email);
  if (!s?.owner_id) return "";
  const r = await fetch(`${SB()}/auth/v1/admin/users/${s.owner_id}`, { headers: svcHeaders() });
  return r.ok ? String((await r.json())?.email || "") : "";
}

const fmtDay = (d?: string | null) => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
const settingsOf = (d: { settings?: Record<string, unknown> }) => {
  const s = d.settings || {};
  return {
    sendAfter: Math.max(0, Math.min(240, Number(s.send_after_minutes ?? 2))),
    threshold: Math.max(80, Math.min(99.9, Number(s.match_threshold ?? 95))),
    autoSend: s.auto_send !== false,
  };
};
const expired = (d: { expires_on?: string | null }) => !!d.expires_on && new Date(d.expires_on + "T23:59:59Z").getTime() < Date.now();

// ---------- the work ----------
// The guest's email, exactly as it goes out (used to send it, and to preview it first)
async function messageFor(g: Record<string, any>) {
  const [d] = await get(`event_drops?id=eq.${g.drop_id}&select=id,title,expires_on,studio_id,settings`);
  const [s] = await get(`studios?id=eq.${d.studio_id}&select=name,slug,custom_domain,custom_domain_status`);
  const links = await get(`event_photo_guests?guest_id=eq.${g.id}&select=photo_id,sent_at`);
  if (!links.length) throw new Error("No photos yet");
  if (g.channel === "whatsapp") throw new Error("This guest chose WhatsApp: send it from the drop page");
  if (!g.email) throw new Error("No email address");
  const m = linkEmail({ first: g.first_name, event: d.title, studio: s.name, link: `${linkBase(d, s)}/m/${g.view_token}`, count: links.length, until: fmtDay(d.expires_on), again: !!g.sent_at, promo: await promoFor(d, d.studio_id) });
  return { ...m, studio: s.name };
}
async function sendGuest(g: Record<string, any>) {
  const m = await messageFor(g);
  await mail({ email: g.email, name: g.first_name }, m.subject, m.html, m.studio);
  await markSent(g);
}

// The link has gone out (email, or the editor's WhatsApp): mark the photos sent and delete the selfie's face data now
async function markSent(g: Record<string, any>) {
  const now = new Date().toISOString();
  await patch(`event_photo_guests?guest_id=eq.${g.id}&sent_at=is.null`, { sent_at: now });
  // The link is sent, so the selfie's face data goes now
  if (g.face_id) await deleteFaces(g.drop_id, [g.face_id]).catch((e) => console.error("delete face", why(e)));
  await patch(`event_guests?id=eq.${g.id}`, { sent_at: now, sent_count: (g.sent_count || 0) + 1, send_error: null, face_id: null, ...(g.face_id ? { selfie_deleted_at: now } : {}) });
}

// Blurry or eyes-closed shots, from the faces that matter (not tiny faces in the background)
function qualityFlags(faces: any[]) {
  const main = faces.filter((f) => (f.BoundingBox?.Width || 0) >= 0.06);
  if (!main.length) return [];
  const flags: string[] = [];
  if (Math.max(...main.map((f) => Number(f.Quality?.Sharpness ?? 100))) < BLUR_BELOW) flags.push("blurry");
  if (main.some((f) => f.EyesOpen?.Value === false && Number(f.EyesOpen?.Confidence || 0) >= 85)) flags.push("eyes_closed");
  return flags;
}

async function matchPhoto(p: Record<string, any>, d: Record<string, any>) {
  const { threshold } = settingsOf(d);
  const found = new Map<string, { how: string; similarity: number | null }>();
  let note = "";
  let flags: string[] = [];
  const img = { Bytes: b64(await photoBytes(p)) };
  if (FACES_ON()) {
    try { flags = qualityFlags((await rek("DetectFaces", { Image: img, Attributes: ["ALL"] })).FaceDetails || []); }
    catch (e) { console.error("detect faces", why(e)); }
  }
  const haveFaces = FACES_ON() && (await get(`event_guests?drop_id=eq.${d.id}&face_id=not.is.null&select=id&limit=1`)).length > 0;
  if (haveFaces) {
    // Index this photo's faces just long enough to compare each one with the guests' selfies, then delete them
    let idx: any = null;
    try { idx = await rek("IndexFaces", { CollectionId: collectionOf(d.id), Image: img, ExternalImageId: `p_${p.id}`, MaxFaces: 30, QualityFilter: "LOW", DetectionAttributes: [] }); }
    catch (e) { if ((e as { code?: string }).code !== "ResourceNotFoundException") throw e; }
    const faceIds: string[] = (idx?.FaceRecords || []).map((f: any) => f.Face.FaceId);
    try {
      for (const fid of faceIds) {
        const r = await rek("SearchFaces", { CollectionId: collectionOf(d.id), FaceId: fid, FaceMatchThreshold: threshold, MaxFaces: 20 });
        for (const m of r.FaceMatches || []) {
          const ext = String(m.Face?.ExternalImageId || "");
          if (!ext.startsWith("g_")) continue;
          const gid = ext.slice(2);
          const best = found.get(gid);
          if (!best || (best.similarity ?? 0) < m.Similarity) found.set(gid, { how: "face", similarity: Math.round(m.Similarity * 10) / 10 });
        }
      }
    } finally { await deleteFaces(d.id, faceIds).catch((e) => console.error("delete photo faces", why(e))); }
    if (!found.size) note = faceIds.length ? "Face not matched to a guest" : "No clear face";
  }
  // Guest code cards in the picture (no-selfie guests hold theirs up). Read in group shots too, so a mixed group reaches everyone.
  const codeGuests = FACES_ON() && (await get(`event_guests?drop_id=eq.${d.id}&route=eq.code&select=id&limit=1`)).length > 0;
  if (FACES_ON() && (codeGuests || !found.size)) {
    const t = await rek("DetectText", { Image: img });
    const text = (t.TextDetections || []).filter((x: any) => x.Type === "LINE").map((x: any) => String(x.DetectedText).toUpperCase()).join(" ");
    const re = new RegExp(`\\b${d.code_prefix}\\s*[-–]?\\s*(\\d{1,4})\\b`, "g");
    const codes = [...text.matchAll(re)].map((m) => `${d.code_prefix}-${m[1].padStart(3, "0")}`);
    if (codes.length) {
      const gs = await get(`event_guests?drop_id=eq.${d.id}&code=in.(${codes.map(encodeURIComponent).join(",")})&select=id`);
      gs.forEach((g: any) => { if (!found.has(g.id)) found.set(g.id, { how: "code", similarity: null }); });
      if (!gs.length && !found.size) note = `Code ${codes[0]} isn't a guest`;
    }
  }
  if (!FACES_ON()) note = "Face matching is off: pick the guest";
  if (found.size) {
    await post("event_photo_guests", [...found].map(([guest_id, v]) => ({ photo_id: p.id, guest_id, drop_id: d.id, studio_id: d.studio_id, how: v.how, similarity: v.similarity })),
      { Prefer: "resolution=ignore-duplicates,return=minimal" });
    note = "";
  } else if (!note) note = "No guest found";
  await patch(`event_photos?id=eq.${p.id}`, { match_state: "done", note, flags });
  return found.size;
}

async function tick(dropId?: string) {
  const sent: string[] = [], failed: string[] = [];
  // 1. Send links that are due: guests with unsent photos, a few minutes after their last new photo.
  // Only events that actually have photos waiting are looked at, so this stays quick however many events there are.
  const waiting = dropId ? [dropId] : [...new Set((await get(`event_photo_guests?sent_at=is.null&select=drop_id&limit=10000`)).map((r: any) => r.drop_id))];
  const drops = waiting.length ? await get(`event_drops?id=in.${inList(waiting.slice(0, 200))}&select=id,settings`) : [];
  for (const d of drops) {
    const { sendAfter, autoSend } = settingsOf(d);
    if (!autoSend) continue;
    const pend = await get(`event_photo_guests?drop_id=eq.${d.id}&sent_at=is.null&select=guest_id,created_at&order=created_at.desc&limit=5000`);
    const last = new Map<string, number>();
    for (const l of pend) last.set(l.guest_id, Math.max(last.get(l.guest_id) || 0, new Date(l.created_at).getTime()));
    const due = [...last].filter(([, t]) => Date.now() - t >= sendAfter * 60000).map(([id]) => id).slice(0, 25);
    if (!due.length) continue;
    const gs = await get(`event_guests?id=in.${inList(due)}&channel=eq.email&email=not.is.null&send_error=is.null&select=*`);
    for (const g of gs) {
      try { await sendGuest(g); sent.push(g.id); }
      catch (e) { failed.push(g.id); await patch(`event_guests?id=eq.${g.id}`, { send_error: why(e) }); }
    }
  }
  // 2. Backstop: selfie face data never stays longer than 24 hours
  const cut = new Date(Date.now() - SELFIE_HOURS * 3600e3).toISOString();
  const old = await get(`event_guests?face_id=not.is.null&created_at=lt.${cut}&select=id,drop_id,face_id&limit=500`);
  const byDrop = new Map<string, any[]>();
  old.forEach((g: any) => byDrop.set(g.drop_id, [...(byDrop.get(g.drop_id) || []), g]));
  for (const [did, gs] of byDrop) {
    try {
      await deleteFaces(did, gs.map((g) => g.face_id));
      await patch(`event_guests?id=in.${inList(gs.map((g) => g.id))}`, { face_id: null, selfie_deleted_at: new Date().toISOString() });
    } catch (e) { console.error("backstop", why(e)); }
  }
  return { sent: sent.length, failed: failed.length, selfies_cleared: old.length };
}

// ---------- the door ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b: Record<string, any> = {};
  try { b = await req.json(); } catch { /* empty */ }

  try {
    // ----- guests -----
    if (b.action === "info") {
      if (!isId(b.token)) return json({ error: "This QR code isn't right. Ask the photographer for help." }, 404);
      const [d] = await get(`event_drops?token=eq.${b.token}&select=id,title,event_date,location,status,code_prefix,studio_id`);
      if (!d) return json({ error: "We couldn't find this event. Ask the photographer for help." }, 404);
      const [s] = await get(`studios?id=eq.${d.studio_id}&select=name,logo_path,plan`);
      return json({ title: d.title, event_date: d.event_date, location: d.location, open: d.status === "live" && await usable(d.id), studio: s?.name || "", logo_path: s?.plan === "free" ? null : s?.logo_path || null, faces: FACES_ON() });
    }

    if (b.action === "join") {
      if (!isId(b.token)) return json({ error: "This QR code isn't right." }, 404);
      const first = String(b.first_name || "").trim().slice(0, 60);
      const channel = b.channel === "whatsapp" ? "whatsapp" : "email";
      const email = channel === "email" ? String(b.email || "").trim().toLowerCase().slice(0, 200) : "";
      const digits = String(b.whatsapp || "").replace(/\D/g, "").replace(/^00/, "");
      const whatsapp = channel === "whatsapp" ? `+${digits}` : "";
      if (!first) return json({ error: "Please type your first name." }, 400);
      if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "Please check your email address." }, 400);
      if (channel === "whatsapp" && (digits.length < 8 || digits.length > 15)) return json({ error: "Please check your WhatsApp number." }, 400);
      const route = b.route === "code" || !FACES_ON() ? "code" : "selfie";
      if (route === "selfie" && b.consent !== true) return json({ error: "Please agree before taking a selfie." }, 400);
      try {
        const consentVersion = route === "selfie" && b.consent === true ? String(b.consent_version || "").replace(/[^a-z0-9-]/gi, "").slice(0, 40) || "unknown" : null;
        const [r] = await q("rpc/event_drop_join", { method: "POST", body: JSON.stringify({ p_token: b.token, p_first: first, p_email: email, p_whatsapp: whatsapp, p_channel: channel, p_route: route, p_consent: b.consent === true, p_consent_version: consentVersion }) });
        return json({ view_token: r.view_token, code: r.code, route });
      } catch (e) {
        const m = why(e);
        if (/event closed/.test(m)) return json({ error: "Sign-ups for this event have closed." }, 409);
        if (/event full/.test(m)) return json({ error: "This event is full. Ask the photographer for help." }, 409);
        if (/event not found/.test(m)) return json({ error: "We couldn't find this event." }, 404);
        throw e;
      }
    }

    if (b.action === "selfie") {
      if (!isId(b.guest)) return json({ error: "Please start again." }, 404);
      if (!FACES_ON()) return json({ error: "Selfies aren't switched on for this event yet. You'll get a guest code instead." }, 503);
      const [g] = await get(`event_guests?view_token=eq.${b.guest}&select=id,drop_id,route,consent_at,face_id,created_at,selfie_tries`);
      if (!g || g.route !== "selfie" || !g.consent_at) return json({ error: "Please start again." }, 404);
      if (Date.now() - new Date(g.created_at).getTime() > SELFIE_HOURS * 3600e3) return json({ error: "This sign-up has expired. Please scan the QR code again." }, 410);
      const image = String(b.image || "").replace(/^data:image\/\w+;base64,/, "");
      if (image.length < 2000 || image.length > 4_000_000) return json({ error: "That photo didn't come through. Please try again." }, 400);
      if ((g.selfie_tries || 0) >= 6) return json({ error: "That's a lot of tries. No problem: show your guest code to the photographer instead." }, 429);
      await patch(`event_guests?id=eq.${g.id}`, { selfie_tries: (g.selfie_tries || 0) + 1 });
      let r: any;
      try {
        await ensureCollection(g.drop_id);
        if (g.face_id) await deleteFaces(g.drop_id, [g.face_id]);
        r = await rek("IndexFaces", { CollectionId: collectionOf(g.drop_id), Image: { Bytes: image }, ExternalImageId: `g_${g.id}`, MaxFaces: 1, QualityFilter: "MEDIUM", DetectionAttributes: [] });
      } catch (e) {
        // Face matching itself is down (AWS keys, permissions, limits): don't leave the guest stuck. They get a guest code instead.
        const c = (e as { code?: string }).code;
        if (c === "InvalidParameterException" || c === "InvalidImageFormatException" || c === "ImageTooLargeException") return json({ error: "That photo didn't work. Please try another one." }, 400);
        console.error("selfie fallback to code", why(e));
        await patch(`event_guests?id=eq.${g.id}`, { route: "code", face_id: null });
        return json({ ok: false, fallback: "code" });
      }
      const face = r.FaceRecords?.[0]?.Face;
      if (!face) return json({ error: "I couldn't see your face clearly. Face the light, hold the phone at eye level, and try again." }, 422);
      await patch(`event_guests?id=eq.${g.id}`, { face_id: face.FaceId, selfie_at: new Date().toISOString() });
      return json({ ok: true });
    }

    if (b.action === "mine") {
      if (!isId(b.guest)) return json({ error: "This link isn't right." }, 404);
      const [g] = await get(`event_guests?view_token=eq.${b.guest}&select=id,first_name,drop_id,code,route,sent_at`);
      if (!g) return json({ error: "This link isn't working any more." }, 404);
      const [d] = await get(`event_drops?id=eq.${g.drop_id}&select=title,event_date,expires_on,studio_id,settings`);
      const [s] = await get(`studios?id=eq.${d.studio_id}&select=name,logo_path,plan`);
      const base = { first_name: g.first_name, code: g.code, route: g.route, title: d.title, event_date: d.event_date, expires_on: d.expires_on, studio: s?.name || "", logo_path: s?.plan === "free" ? null : s?.logo_path || null, promo: await promoFor(d, d.studio_id) };
      if (expired(d)) return json({ ...base, expired: true, photos: [] });
      try { (base as Record<string, unknown>).orders = await count(`event_print_orders?guest_id=eq.${g.id}&select=id`); } catch { /* update 42 not run yet */ }
      const links = await get(`event_photo_guests?guest_id=eq.${g.id}&select=photo_id`);
      const photos = links.length ? await get(`event_photos?id=in.${inList(links.map((l: any) => l.photo_id))}&select=id,path,name,width,height,has_thumb&order=created_at.asc`) : [];
      return json({ ...base, photos });
    }

    if (b.action === "order_prints") {
      if (!isId(b.guest)) return json({ error: "This link isn't right." }, 404);
      const [g] = await get(`event_guests?view_token=eq.${b.guest}&select=id,first_name,drop_id,studio_id,channel,email,whatsapp`);
      if (!g) return json({ error: "This link isn't working any more." }, 404);
      const [d] = await get(`event_drops?id=eq.${g.drop_id}&select=id,title,expires_on,studio_id,settings`);
      if (expired(d)) return json({ error: "This photos link has closed." }, 410);
      const promo = await promoFor(d, d.studio_id);
      if (!promo?.prints) return json({ error: "Prints can't be ordered for this event." }, 409);
      const want = new Map<string, number>();
      for (const it of (Array.isArray(b.items) ? b.items : []).slice(0, 100)) {
        const qty = Math.floor(Number(it?.qty));
        if (isId(it?.photo_id) && qty >= 1) want.set(it.photo_id, Math.min(20, qty));
      }
      if (!want.size) return json({ error: "Pick at least one photo." }, 400);
      // Only the guest's own photos
      const mine = await get(`event_photo_guests?guest_id=eq.${g.id}&photo_id=in.${inList([...want.keys()])}&select=photo_id`);
      const ok = new Set(mine.map((l: any) => l.photo_id));
      if (!ok.size) return json({ error: "Pick at least one of your photos." }, 400);
      if (await count(`event_print_orders?guest_id=eq.${g.id}&created_at=gt.${new Date(Date.now() - 864e5).toISOString()}&select=id`) >= 5) return json({ error: "That's a lot of orders today. Please contact the studio directly." }, 429);
      const ps = await get(`event_photos?id=in.${inList([...ok])}&select=id,path,name&order=created_at.asc`);
      const items = ps.map((p: any) => ({ photo_id: p.id, path: p.path, name: p.name || "", qty: want.get(p.id) || 1 }));
      const prints = items.reduce((n: number, x: any) => n + x.qty, 0);
      const contact = g.channel === "whatsapp" ? g.whatsapp : g.email;
      const note = String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 300);
      await post("event_print_orders", { drop_id: d.id, studio_id: d.studio_id, guest_id: g.id, guest_name: g.first_name, contact: contact || "", channel: g.channel, items, prints, price: promo.prints_price, note }, { Prefer: "return=minimal" });
      try {
        const [s] = await get(`studios?id=eq.${d.studio_id}&select=name`);
        const to = await studioEmail(d.studio_id);
        if (to) {
          const m = orderEmail({ studio: s?.name || "", event: d.title, name: g.first_name, contact: contact || "", channel: g.channel, items, prints, price: promo.prints_price, note, link: `${APP_URL}/events/${d.id}` });
          await mail({ email: to }, m.subject, m.html, "Jovita");
        }
      } catch (e) { console.error("order email", why(e)); } // the order is saved and shows on the event page either way
      return json({ ok: true, prints });
    }

    if (b.action === "forget") {
      if (!isId(b.guest)) return json({ error: "This link isn't right." }, 404);
      const [g] = await get(`event_guests?view_token=eq.${b.guest}&select=id,drop_id,face_id`);
      if (!g) return json({ ok: true });
      if (g.face_id) await deleteFaces(g.drop_id, [g.face_id]);
      await del(`event_guests?id=eq.${g.id}`);
      return json({ ok: true });
    }

    if (b.action === "tick" && !req.headers.get("Authorization")?.includes(".")) return json(await tick());

    // ----- editors -----
    const auth = req.headers.get("Authorization") || "";
    const ur = await fetch(`${SB()}/auth/v1/user`, { headers: { Authorization: auth, apikey: env("SUPABASE_ANON_KEY") } });
    if (!ur.ok) return b.action === "tick" ? json(await tick()) : json({ error: "Please sign in again" }, 401);
    const user = await ur.json();
    const [studio] = await get(`studios?owner_id=eq.${user.id}&select=id,name&limit=1`);
    // Who may work on an event: its owner, or an editor the owner invited (whatever the editor's own plan).
    // need.owner: owner only. need.usable: the event must still be usable (Studio plan, or not yet ended after a downgrade).
    const access = async (id: unknown, need: { owner?: boolean; usable?: boolean } = {}) => {
      if (!isId(id)) throw new Error("Event not found");
      const [d] = await get(`event_drops?id=eq.${id}&select=*`);
      if (!d) throw new Error("Event not found");
      const owner = !!studio && d.studio_id === studio.id;
      if (!owner && (need.owner || !(await get(`event_editors?drop_id=eq.${d.id}&user_id=eq.${user.id}&select=drop_id`)).length)) throw new Error("Event not found");
      if (need.usable && !(await usable(d.id))) throw new Error(STUDIO_ONLY);
      return d;
    };
    const myDrop = (id: unknown) => access(id, { owner: true });
    const drops = new Map<string, any>();
    const cached = async (id: string, need: { owner?: boolean; usable?: boolean } = {}) => {
      const k = id + JSON.stringify(need);
      if (!drops.has(k)) drops.set(k, await access(id, need));
      return drops.get(k);
    };

    if (b.action === "tick") { await access(b.drop_id); return json(await tick(b.drop_id)); }

    // An editor opens the owner's invite link
    if (b.action === "join_editor") {
      if (!isId(b.editor_token)) return json({ error: "This invite link isn't right." }, 404);
      const [d] = await get(`event_drops?editor_token=eq.${b.editor_token}&select=id,title,studio_id`);
      if (!d) return json({ error: "This invite link isn't working any more. Ask for a new one." }, 404);
      if (!(await usable(d.id))) return json({ error: "This event has ended." }, 410);
      if (!studio || d.studio_id !== studio.id) {
        await post("event_editors", { drop_id: d.id, user_id: user.id, label: String(studio?.name || user.email || "Editor").slice(0, 80) },
          { Prefer: "resolution=ignore-duplicates,return=minimal" });
      }
      return json({ drop_id: d.id, title: d.title });
    }

    // Upload links for an event's photos (editors upload into the owner's event folder; the files count as the owner's)
    if (b.action === "sign_upload") {
      const d = await access(b.drop_id, { usable: true });
      const files = (Array.isArray(b.files) ? b.files : []).slice(0, 20);
      if (!files.length) return json({ error: "No files" }, 400);
      const aws = r2();
      const sign = async (path: string) => {
        const u = new URL(objUrl(path));
        u.searchParams.set("X-Amz-Expires", "3600");
        return (await aws.sign(new Request(u, { method: "PUT" }), { aws: { signQuery: true } })).url;
      };
      const out = await Promise.all(files.map(async (f: any) => {
        const ext = String(f?.ext || "jpg").toLowerCase();
        if (!/^(jpe?g|png|webp)$/.test(ext)) throw new Error("Only JPEG, PNG or WebP photos");
        const path = `${d.studio_id}/events/${d.id}/${crypto.randomUUID()}.${ext}`;
        return { path, url: await sign(path), thumb_url: f?.thumb ? await sign(thumbPath(path)) : null };
      }));
      return json({ files: out });
    }

    if (b.action === "remove_photo") {
      if (!isId(b.photo_id)) return json({ error: "Photo not found" }, 404);
      const [p] = await get(`event_photos?id=eq.${b.photo_id}&select=id,drop_id,path`);
      if (!p) return json({ ok: true });
      await access(p.drop_id);
      const aws = r2();
      await aws.fetch(objUrl(p.path), { method: "DELETE" }).catch(() => {});
      await aws.fetch(objUrl(thumbPath(p.path)), { method: "DELETE" }).catch(() => {});
      await del(`event_photos?id=eq.${p.id}`);
      return json({ ok: true });
    }

    if (b.action === "match") {
      const ids = (Array.isArray(b.photo_ids) ? b.photo_ids : []).filter(isId).slice(0, 10);
      if (!ids.length) return json({ error: "No photos" }, 400);
      const photos = await get(`event_photos?id=in.${inList(ids)}&select=*`);
      const out: Record<string, number | string> = {};
      for (const p of photos) {
        const d = await cached(p.drop_id, { usable: true });
        try { out[p.id] = await matchPhoto(p, d); }
        catch (e) { out[p.id] = why(e); await patch(`event_photos?id=eq.${p.id}`, { match_state: "failed", note: "Couldn't check faces: " + why(e).slice(0, 80) }); }
      }
      return json({ results: out, faces: FACES_ON() });
    }

    if (b.action === "send") {
      const ids = (Array.isArray(b.guest_ids) ? b.guest_ids : []).filter(isId).slice(0, 50);
      const gs = ids.length ? await get(`event_guests?id=in.${inList(ids)}&select=*`) : [];
      const results: Record<string, string> = {};
      for (const g of gs) {
        await cached(g.drop_id);
        try { await sendGuest(g); results[g.id] = "sent"; }
        catch (e) { results[g.id] = why(e); await patch(`event_guests?id=eq.${g.id}`, { send_error: why(e) }); }
      }
      return json({ results });
    }

    if (b.action === "preview") {
      if (!isId(b.guest_id)) return json({ error: "Guest not found" }, 404);
      const [g] = await get(`event_guests?id=eq.${b.guest_id}&select=*`);
      if (!g) return json({ error: "Guest not found" }, 404);
      await access(g.drop_id);
      const m = await messageFor(g);
      return json({ to: g.email, subject: m.subject, html: m.html });
    }

    if (b.action === "sent_whatsapp") {
      const ids = (Array.isArray(b.guest_ids) ? b.guest_ids : []).filter(isId).slice(0, 50);
      const gs = ids.length ? await get(`event_guests?id=in.${inList(ids)}&select=*`) : [];
      for (const g of gs) { await cached(g.drop_id); await markSent(g); }
      return json({ ok: true, marked: gs.length });
    }

    if (b.action === "to_gallery") {
      const d = await access(b.drop_id, { owner: true, usable: true });
      if (!isId(b.gallery_id)) return json({ error: "Gallery not found" }, 404);
      const [gal] = await get(`galleries?id=eq.${b.gallery_id}&studio_id=eq.${studio.id}&select=id,cover_path,sets`);
      if (!gal) return json({ error: "Gallery not found" }, 404);
      const setId = Array.isArray(gal.sets) && gal.sets[0]?.id ? gal.sets[0].id : "highlights";
      const after = typeof b.after === "string" && b.after ? `&created_at=gt.${encodeURIComponent(b.after)}` : "";
      const batch = await get(`event_photos?drop_id=eq.${d.id}${after}&select=*&order=created_at.asc&limit=40`);
      const start = await count(`gallery_photos?gallery_id=eq.${gal.id}&select=id`);
      const aws = r2();
      const rows: any[] = [];
      let i = 0;
      await Promise.all(Array.from({ length: Math.min(6, batch.length) }, async () => {
        while (i < batch.length) {
          const p = batch[i++];
          const ext = (p.path.split(".").pop() || "jpg").toLowerCase();
          const np = `${studio.id}/${gal.id}/${crypto.randomUUID()}.${ext}`;
          const copy = (from: string, to: string) => aws.fetch(objUrl(to), { method: "PUT", headers: { "x-amz-copy-source": `/${BUCKET}/${enc(from)}` } });
          const r = await copy(p.path, np);
          if (!r.ok) { console.error("copy", r.status); continue; }
          if (p.has_thumb) await copy(thumbPath(p.path), thumbPath(np));
          rows.push({ studio_id: studio.id, gallery_id: gal.id, set_id: setId, path: np, name: p.name, width: p.width, height: p.height, bytes: p.bytes, has_thumb: p.has_thumb, position: Number(start || 0) + batch.indexOf(p) });
        }
      }));
      if (rows.length) await post("gallery_photos", rows, { Prefer: "return=minimal" });
      const total = await count(`gallery_photos?gallery_id=eq.${gal.id}&select=id`);
      await patch(`galleries?id=eq.${gal.id}`, { photo_count: total, ...(gal.cover_path || !rows[0] ? {} : { cover_path: rows[0].path }) });
      const done = batch.length < 40;
      if (done) await patch(`event_drops?id=eq.${d.id}`, { gallery_id: gal.id, updated_at: new Date().toISOString() });
      return json({ copied: rows.length, failed: batch.length - rows.length, next: batch.length ? batch[batch.length - 1].created_at : null, done });
    }

    if (b.action === "delete_drop") {
      const d = await myDrop(b.drop_id);
      if (FACES_ON()) { try { await rek("DeleteCollection", { CollectionId: collectionOf(d.id) }); } catch (e) { if ((e as { code?: string }).code !== "ResourceNotFoundException") throw e; } }
      const aws = r2();
      for (;;) {
        const ps = await get(`event_photos?drop_id=eq.${d.id}&select=id,path&limit=200`);
        if (!ps.length) break;
        let i = 0;
        await Promise.all(Array.from({ length: 8 }, async () => { while (i < ps.length) { const p = ps[i++]; await aws.fetch(objUrl(p.path), { method: "DELETE" }).catch(() => {}); await aws.fetch(objUrl(thumbPath(p.path)), { method: "DELETE" }).catch(() => {}); } }));
        await del(`event_photos?id=in.${inList(ps.map((p: any) => p.id))}`);
      }
      await del(`event_drops?id=eq.${d.id}`);
      return json({ ok: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(b.action, why(e));
    const m = why(e);
    if (/AccessDenied|not authorized|UnrecognizedClient|InvalidSignature|security token/i.test(m)) return json({ error: "Face matching couldn't sign in to AWS. Check the AWS keys in Supabase secrets." }, 502);
    if (m === STUDIO_ONLY) return json({ error: m, studio_only: true }, 403);
    return json({ error: m === "Event not found" ? m : "Something went wrong. Please try again." }, m === "Event not found" ? 404 : 500);
  }
});
