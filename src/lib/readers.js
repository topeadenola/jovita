// Counts how Spotlight posts are read (update 55), for HQ › Spotlight. No cookie, no name, nothing kept on the reader's device:
// a random number that only lives while the page is open. If anything here fails, the reader never notices.
import { supabase } from "../supabase";

const WORDS_A_MINUTE = 238;
// Where they came from: a ?from= on links copied in HQ, else what the browser says
export function source(search = location.search, ref = document.referrer, ua = navigator.userAgent) {
  const q = new URLSearchParams(search), said = (q.get("from") || q.get("utm_source") || "").toLowerCase();
  const names = [["facebook", /facebook|fb\.|^fb$/], ["instagram", /instagram|^ig$/], ["whatsapp", /whatsapp|wa\.me/], ["linkedin", /linkedin|lnkd/], ["x", /twitter|^x$|x\.com|t\.co$/], ["email", /mail|resend|brevo|newsletter/], ["google", /google/]];
  const find = (s) => names.find(([, r]) => r.test(s))?.[0];
  if (said) return find(said) || "other";
  if (/FBAN|FBAV/.test(ua)) return "facebook";
  if (/Instagram/.test(ua)) return "instagram";
  if (/WhatsApp/.test(ua)) return "whatsapp";
  let host = ""; try { host = new URL(ref).hostname.toLowerCase(); } catch { return q.has("fbclid") ? "facebook" : "direct"; }
  if (host === location.hostname) return /\/spotlight/.test(ref) ? "spotlight" : "jovita";
  if (/(^|\.)getjovita\.com$/.test(host)) return "jovita";
  return find(host) || "other";
}
// Finished = reached the end after at least 40% of the time it takes to read it, so a fast scroll doesn't count
export const needed = (words) => Math.max(15, Math.round((words / WORDS_A_MINUTE) * 60 * 0.4));

// Starts counting one post. Returns a function that stops.
export function readers(slug, inside) {
  if (navigator.webdriver || /bot|crawl|spider|preview|headless|lighthouse/i.test(navigator.userAgent)) return () => {};
  const id = crypto.randomUUID(), body = document.querySelector(".sp-body");
  if (!body) return () => {};
  const need = needed((body.textContent.match(/\S+/g) || []).length);
  let on = false, half = false, end = false, seconds = 0, clicked = false, active = Date.now(), sent = "", left = false;
  const send = (last) => {
    const p = { p_id: id, p_half: half, p_finished: end && seconds >= need, p_seconds: seconds, p_clicked: clicked }, s = JSON.stringify(p);
    if (!on || s === sent) return;
    sent = s;
    // keepalive lets the last one go out while the page is closing
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/spotlight_progress`, { method: "POST", keepalive: !!last, headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: s }).catch(() => {});
  };
  const look = () => {
    active = Date.now();
    const r = body.getBoundingClientRect(), seen = innerHeight - r.top;
    if (!half && seen >= r.height / 2) half = true;
    if (!end && seen >= r.height - 40) { end = true; }
  };
  const click = (e) => {
    const a = e.target.closest?.("a[href]"); if (!a) return;
    let u; try { u = new URL(a.href); } catch { return; }
    if ((u.hostname === location.hostname && /^\/(signup|login|pricing)/.test(u.pathname)) || (/^(www\.)?getjovita\.com$/.test(u.hostname) && !/^\/(privacy|terms)/.test(u.pathname))) { clicked = true; send(true); }
  };
  const tick = setInterval(() => {
    // Only time with the page in view and someone moving in the last minute
    if (document.visibilityState !== "visible" || Date.now() - active > 60000) return;
    seconds++;
    if (seconds === 5 || seconds % 30 === 0 || (end && seconds === need)) send();
  }, 1000);
  const hide = () => document.visibilityState === "hidden" && send(true), leave = () => send(true);
  const move = () => { active = Date.now(); };
  addEventListener("scroll", look, { passive: true }); addEventListener("pointermove", move, { passive: true }); addEventListener("touchstart", move, { passive: true });
  document.addEventListener("click", click, true); document.addEventListener("visibilitychange", hide); addEventListener("pagehide", leave);
  const stop = () => { if (left) return; left = true; send(true); clearInterval(tick); removeEventListener("scroll", look); removeEventListener("pointermove", move); removeEventListener("touchstart", move); document.removeEventListener("click", click, true); document.removeEventListener("visibilitychange", hide); removeEventListener("pagehide", leave); };
  supabase.rpc("spotlight_open", { p_id: id, p_slug: slug, p_source: inside ? "spotlight" : source() }).then(({ data }) => { on = data === true; if (!on) stop(); else { look(); if (left) { sent = ""; send(true); } } }, stop);
  return stop;
}
