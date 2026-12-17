// Event Drop helpers: talking to the "event-drop" function, guest and photo states, QR codes and posters.
import { supabase } from "../supabase";
import { studioBase } from "./links";

// Calls the event-drop Supabase function. Throws an Error with a friendly message.
export async function callDrop(action, body = {}) {
  const { data, error } = await supabase.functions.invoke("event-drop", { body: { action, ...body } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch { /* keep */ }
    if (/Failed to send|FunctionsFetchError|404/.test(msg)) msg = "Event Drop isn't switched on yet (the event-drop function isn't deployed).";
    const e = new Error(msg); e.status = error.context?.status; throw e;
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// Each laptop names itself (Laptop A, Laptop B) so editors can tell their uploads apart
export function deviceLabel() {
  try { return localStorage.getItem("jovita-drop-device") || ""; } catch { return ""; }
}
export function setDeviceLabel(v) {
  try { localStorage.setItem("jovita-drop-device", v); } catch { /* private window */ }
}

// Event Drop is part of the Studio plan (Jovita admins can always use it). Uses Jovita's own plan check (my_plan) and is_admin.
export const STUDIO_ONLY = "Event Drop is part of the Studio plan";
export const studioOk = (ui) => ui?.plan?.plan === "studio" || !!ui?.isAdmin;
// After a studio leaves Studio, an event it already made keeps working until it ends:
// the end of the day after its date, or 3 days after it was made. Same rule as the database (update 40, Part 5b).
export function eventEnds(d) {
  if (d?.event_date) { const t = new Date(d.event_date + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + 2); return t.getTime(); }
  return new Date(d?.created_at || 0).getTime() + 3 * 864e5;
}
export const stillRunning = (d) => Date.now() < eventEnds(d);
export const editorInviteLink = (d) => `${location.origin}/events/join/${d.editor_token}`;

// Testing on a Mac (npm run dev only): QR codes and photo links use the Mac's Wi-Fi address (VITE_LAN_ORIGIN in .env.local),
// so a phone on the same Wi-Fi can open them. Live Jovita always uses the studio's own address.
const guestBase = (studio) =>
  import.meta.env.DEV && import.meta.env.VITE_LAN_ORIGIN && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? import.meta.env.VITE_LAN_ORIGIN : studioBase(studio);

export const guestLink = (d, studio, route) => `${guestBase(studio)}/e/${d.token}${route === "code" ? "?route=code" : ""}`;
export const photosLink = (g, studio) => `${guestBase(studio)}/m/${g.view_token}`;

// WhatsApp: the editor sends the link from the studio's own WhatsApp (no WhatsApp Business API needed).
// A fixed message, the same every time. Opens WhatsApp (web or app) with it ready to send.
export function waText(g, drop, studio, again) {
  return `Hi ${g.first_name}, ${again ? "more photos" : "your photos"} from ${drop.title} are ready: ${photosLink(g, studio)}\n\n`
    + (g.route === "selfie" ? "Your selfie has now been deleted.\n\n" : "") + (studio?.name || "");
}
export const waLink = (g, drop, studio) => `https://wa.me/${String(g.whatsapp || "").replace(/\D/g, "")}?text=${encodeURIComponent(waText(g, drop, studio, !!g.sent_at))}`;
export const contactOf = (g) => (g.channel === "whatsapp" ? `WhatsApp ${g.whatsapp || ""}` : g.email || "");

// Photo checks set by the server (face detection)
export const FLAG_LABEL = { blurry: "Blurry?", eyes_closed: "Eyes closed?" };
export const flagsOf = (p) => (Array.isArray(p?.flags) ? p.flags.filter((f) => FLAG_LABEL[f]) : []);

// auto_send off: the photographer checks each guest's photos and message, then sends it (the preview on the event and drop pages)
export const DEFAULTS = { send_after_minutes: 2, match_threshold: 95, days_open: 30, auto_send: false };
export const settingsOf = (d) => ({ ...DEFAULTS, ...(d?.settings || {}) });

// Initials for guest codes: "HorploadWorks Studio" → "HW", "Jovita" → "JV"
export function codePrefix(name = "") {
  const caps = (name.match(/[A-Z]/g) || []).join("");
  const words = name.trim().split(/\s+/).filter(Boolean);
  const p = caps.length >= 2 ? caps.slice(0, 2) : words.length >= 2 ? words[0][0] + words[1][0] : (words[0] || "JV").slice(0, 2);
  const up = p.toUpperCase().replace(/[^A-Z]/g, "");
  return up.length >= 2 ? up : "JV";
}

// Photo and guest states, from the links between them
export function indexLinks(links) {
  const byPhoto = new Map(), byGuest = new Map();
  for (const l of links) {
    if (!byPhoto.has(l.photo_id)) byPhoto.set(l.photo_id, []);
    if (!byGuest.has(l.guest_id)) byGuest.set(l.guest_id, []);
    byPhoto.get(l.photo_id).push(l); byGuest.get(l.guest_id).push(l);
  }
  return { byPhoto, byGuest };
}
export function photoState(p, ls = []) {
  if (!ls.length) return p.match_state === "pending" ? "checking" : "needs";
  return ls.every((l) => l.sent_at) ? "sent" : "matched";
}
export function guestState(g, ls = []) {
  if (!ls.length) return "waiting";
  if (ls.some((l) => !l.sent_at)) return g.send_error ? "problem" : "ready";
  return "delivered";
}
export const PHOTO_PILL = {
  checking: ["Checking…", "p-neutral"], needs: ["Needs a match", "p-warning"], matched: ["Matched", "p-info"], sent: ["Sent", "p-success"],
};
export const GUEST_PILL = {
  waiting: ["Waiting for photos", "p-neutral"], ready: ["Ready to send", "p-info"], delivered: ["Delivered", "p-success"], problem: ["Couldn't send", "p-danger"],
};

// QR code as a data URL (plum on white)
export async function qrData(url, width = 600) {
  const QR = (await import("qrcode")).default;
  return QR.toDataURL(url, { margin: 1, width, errorCorrectionLevel: "M", color: { dark: "#261433", light: "#FFFFFF" } });
}

const JO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 220"><path d="M40 112 Q24 118 24 134" fill="none" stroke="#E89A00" stroke-width="12" stroke-linecap="round"/><path d="M160 104 Q186 78 178 52" fill="none" stroke="#E89A00" stroke-width="12" stroke-linecap="round"/><path d="M82 34 H118 A48 48 0 0 1 166 82 V124 A48 48 0 0 1 118 172 H88 L60 194 L66 166 A48 48 0 0 1 34 124 V82 A48 48 0 0 1 82 34 Z" fill="#FFB320"/><rect x="76" y="176" width="18" height="24" rx="9" fill="#261433"/><rect x="110" y="176" width="18" height="24" rx="9" fill="#261433"/><circle cx="78" cy="86" r="8" fill="#261433"/><circle cx="122" cy="86" r="8" fill="#261433"/><path d="M122 102 V110 A22 22 0 0 1 78 110" fill="none" stroke="#261433" stroke-width="8" stroke-linecap="round"/></svg>`;
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

// A printable A4 poster (PNG) for the set: big QR, a few calm words, Jo
export async function posterBlob({ studioName, title, url, route }) {
  await document.fonts?.ready;
  const W = 1240, H = 1754, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = "#FFFFFF"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#261433"; x.textAlign = "center";
  const D = "'Bricolage Grotesque', 'Trebuchet MS', sans-serif", B = "Figtree, 'Segoe UI', sans-serif";
  const fit = (text, font, size, max) => { let s = size; do { x.font = `${font.w} ${s}px ${font.f}`; s -= 2; } while (x.measureText(text).width > max && s > 20); };
  fit(studioName.toUpperCase(), { w: 800, f: D }, 44, W - 160); x.fillText(studioName.toUpperCase(), W / 2, 130);
  x.fillStyle = "#5E5069"; fit(title, { w: 600, f: B }, 40, W - 160); x.fillText(title, W / 2, 190);
  const head = route === "code" ? "Your photos in 45 minutes or more" : "Your photos in 20 minutes or less";
  x.fillStyle = "#261433"; fit(head, { w: 800, f: D }, 96, W - 140); x.fillText(head, W / 2, 330);
  const qr = await loadImg(await qrData(url, 760));
  x.fillStyle = "#FFB320"; x.beginPath(); x.roundRect(W / 2 - 430, 400, 860, 860, 48); x.fill();
  x.fillStyle = "#FFFFFF"; x.beginPath(); x.roundRect(W / 2 - 390, 440, 780, 780, 28); x.fill();
  x.drawImage(qr, W / 2 - 370, 460, 740, 740);
  x.fillStyle = "#261433"; x.font = `700 52px ${B}`; x.fillText("Point your phone camera here", W / 2, 1360);
  x.fillStyle = "#5E5069"; x.font = `500 40px ${B}`;
  x.fillText(route === "code" ? "No selfie? You'll get a guest code instead." : "Take a quick selfie. Photos come by email or WhatsApp.", W / 2, 1430);
  x.fillText(route === "code" ? "Our team matches them, then sends them to you." : "Your selfie is deleted once your photos are sent.", W / 2, 1486);
  try { const jo = await loadImg("data:image/svg+xml;charset=utf-8," + encodeURIComponent(JO_SVG)); x.drawImage(jo, W / 2 - 80, 1530, 160, 176); } catch { /* no Jo */ }
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}

// Read every file from a drag and drop, including whole folders
export async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!items.length) return [...(dt.files || [])];
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) { await new Promise((ok) => entry.file((f) => { out.push(f); ok(); }, ok)); return; }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok) => reader.readEntries(ok, () => ok([])));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of items) await walk(e);
  return out;
}
export const isPhoto = (f) => /^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name);
