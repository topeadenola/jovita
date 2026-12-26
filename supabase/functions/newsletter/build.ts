// Turns a newsletter and a person into the finished email. No network, so it can be tested.
import { BUTTON, DESIGNS, PARA } from "./templates.ts";

export type Letter = { subject: string; preview?: string; body?: string; design: string; button_text?: string; button_url?: string };
export type Links = { click: (url: string) => string; unsub: string; pixel: string };
export const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const NAME = /\{\s*first[ _]?name\s*\}/gi;
export const isWeb = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; } };

// What's wrong with it, in words for the person writing it, or null
export function problem(l: Letter): string | null {
  if (!DESIGNS[l.design]) return "Choose a design.";
  if (!String(l.subject || "").trim()) return "Add a subject.";
  if (l.design === "news" && !String(l.body || "").trim()) return "Write a message.";
  if (String(l.body || "").length > 20000) return "The message is too long.";
  if (l.design === "news" && !!String(l.button_text || "").trim() !== !!String(l.button_url || "").trim()) return "A button needs both words and a link.";
  if (l.design === "news" && l.button_url && !isWeb(l.button_url)) return "The button link should start with https://";
  return null;
}

const why = (audience: string) => audience.startsWith("list:")
  ? "You’re getting this because you signed up for one of Tope’s free photography classes. Not for you?"
  : "You’re getting this because you have a Jovita account. Don’t want news from us?";

export function build(l: Letter, audience: string, first: string, links: Links) {
  const name = first.trim();
  const plainName = (s: string) => s.replace(NAME, () => name || "there");
  let html = DESIGNS[l.design].html;
  if (l.design === "news") {
    const linkify = (s: string) => s.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#261433">${u}</a>`);
    const paras = String(l.body).replace(/\r/g, "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
      .map((p) => PARA.replace("%%", () => linkify(esc(plainName(p))).replace(/\n/g, "<br>"))).join("");
    const button = l.button_text && l.button_url ? BUTTON.replace("%%U%%", () => esc(l.button_url)).replace("%%T%%", () => esc(l.button_text)) : "";
    html = html.replaceAll("%%TITLE%%", () => esc(plainName(l.subject))).replace("%%BODY%%", () => paras + button).replace("%%WHY%%", () => why(audience));
  }
  html = html.replace(/%%NAME\|([^%]*)%%/g, (_, fallback) => (name ? esc(name) : fallback));
  // Every web link goes through ours, so clicks can be counted. Fonts, pictures and the unsubscribe link are left alone.
  html = html.replace(/(<a [^>]*?href=")(https?:\/\/[^"]+)"/g, (_, a, u) => `${a}${esc(links.click(unesc(u)))}"`);
  html = html.replaceAll("%%UNSUB%%", () => esc(links.unsub));
  if (l.preview) html = html.replace(/(<body[^>]*>)/, (b) => `${b}<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(plainName(l.preview!))}</div>`);
  if (links.pixel) html = html.replace("</body>", () => `<img src="${esc(links.pixel)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px"></body>`);
  // A plain-text copy: email without one looks more like spam
  const text = unesc(html.replace(/<(head|style)[\s\S]*?<\/\1>/g, "").replace(/<div style="display:none[\s\S]*?<\/div>/, "")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, "$2 ($1)").replace(/<br>/g, "\n").replace(/<\/(p|h1|h2|tr)>/g, "\n\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "))
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { subject: plainName(l.subject).trim(), html, text };
}
