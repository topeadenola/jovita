// Turns a newsletter and a person into the finished email. No network, so it can be tested, and HQ uses the very same code
// for its preview: what you see there is what gets sent.
import { BUTTON, END, ITEMS, LEAD, LIST, OFFER, PARA, PHOTO, SHELL, STEP, STUDENTS, type Words } from "./templates.ts";
export { STUDENTS };

// body: the message for the Newsletter design; for the past-student designs, the edited words as JSON (empty means the originals)
export type Letter = { subject: string; preview?: string; body?: string; design: string; button_text?: string; button_url?: string };
export type Links = { click: (url: string) => string; unsub: string; pixel: string };
export const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const NAME = /\{\s*first[ _]?name\s*\}/gi;
export const isWeb = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; } };

// The words to use for a past-student design: what was edited, tidied to the shape the design expects
export function wordsOf(l: Letter): Words {
  const base = STUDENTS[l.design].content;
  if (!String(l.body || "").trim()) return base;
  let w: any; try { w = JSON.parse(String(l.body)); } catch { return base; }
  if (!w || typeof w !== "object") return base;
  const s = (k: keyof Words) => (typeof w[k] === "string" ? w[k].trim() : (base[k] as string));
  return { h1: s("h1"), body: s("body"), lead: s("lead"), tag: s("tag"), h2: s("h2"), sub: s("sub"), cta: s("cta"), end: s("end"),
    items: Array.isArray(w.items) ? w.items.slice(0, 3).map((x: any) => [String(x?.[0] ?? "").trim(), String(x?.[1] ?? "").trim()]) : base.items,
    steps: Array.isArray(w.steps) ? w.steps.slice(0, 8).map((x: any) => String(x ?? "").trim()).filter(Boolean) : base.steps };
}

// What's wrong with it, in words for the person writing it, or null. `sending` adds the checks that don't matter for a test.
export function problem(l: Letter, audience = "", sending = false): string | null {
  const news = l.design === "news";
  if (!news && !STUDENTS[l.design]) return "Choose a design.";
  if (sending && !news && !audience.startsWith("list:")) return "This design is for past students. Choose a past-student list, or use the Newsletter design for Jovita users.";
  if (!String(l.subject || "").trim()) return "Add a subject.";
  if (String(l.body || "").length > 20000) return "The message is too long.";
  if (!news) { const w = wordsOf(l); return !w.body ? "Write a message." : w.h2 && !w.cta ? "The offer's button needs words." : null; }
  if (!String(l.body || "").trim()) return "Write a message.";
  if (!!String(l.button_text || "").trim() !== !!String(l.button_url || "").trim()) return "A button needs both words and a link.";
  if (l.button_url && !isWeb(l.button_url)) return "The button link should start with https://";
  return null;
}

const why = (audience: string) => audience.startsWith("list:")
  ? "You’re getting this because you signed up for one of Tope’s free photography classes. Not for you?"
  : "You’re getting this because you have a Jovita account. Don’t want news from us?";
const fill = (t: string, v: Record<string, string>) => t.replace(/%%([A-Z0-9]+)%%/g, (m, k) => (k in v ? v[k] : m));

export function build(l: Letter, audience: string, first: string, links: Links) {
  const d = STUDENTS[l.design], base = d || STUDENTS.lagos;
  const plainName = (s: string) => s.replace(NAME, () => first.trim() || base.name);
  // Words to safe HTML: names filled in, **bold**, links clickable, single line breaks kept
  const rich = (s: string) => esc(plainName(s)).replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:700">$1</strong>')
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#261433">${u}</a>`).replace(/\n/g, "<br>");
  const paras = (s: string) => s.replace(/\r/g, "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => PARA.replace("%%", () => rich(p))).join("");
  const v: Record<string, string> = { LANG: base.lang, TITLE: esc(plainName(l.subject)), SIGN: base.sign, ROLE: base.role, UN: base.un, UNSUB: esc(links.unsub) };
  if (d) {
    // The class photo goes after the greeting and the first paragraph
    const w = wordsOf(l), ph = d.photo ? fill(PHOTO, { F: d.photo[0], C: esc(d.photo[1]), A: esc(d.photo[2]) }) : "";
    const cut = w.body.replace(/\r/g, "").trim().split(/\n\s*\n/), top = cut.slice(0, 2).join("\n\n"), rest = cut.slice(2).join("\n\n");
    const items = w.items.map((x, i) => (x[0] || x[1] ? fill(ITEMS[i], { T: rich(x[0]), D: rich(x[1]) }) : "")).join("");
    Object.assign(v, {
      H1: rich(w.h1), BODY: paras(top) + ph + paras(rest), FOOT: d.foot, LEADP: w.lead ? fill(LEAD, { LEAD: rich(w.lead) }) : "", ENDP: w.end ? fill(END, { END: rich(w.end) }) : "",
      LIST: items ? fill(LIST, { ITEMS: items }) : "",
      OFFER: w.h2 ? fill(OFFER, { TAG: rich(w.tag), H2: rich(w.h2), SUB: rich(w.sub), CTA: esc(w.cta), STEPS: w.steps.map((s, i) => fill(STEP, { N: String(i + 1), T: rich(s) })).join("") }) : "",
    });
  } else {
    const button = l.button_text && l.button_url ? fill(BUTTON, { U: esc(l.button_url), T: esc(l.button_text) }) : "";
    Object.assign(v, { H1: rich(l.subject), BODY: paras(String(l.body || "")) + button, LEADP: "", LIST: "", OFFER: "", ENDP: "", FOOT: why(audience) });
  }
  let html = fill(SHELL, v);
  // Every web link goes through ours, so clicks can be counted. Fonts, pictures and the unsubscribe link are left alone.
  html = html.replace(/(<a [^>]*?href=")(https?:\/\/[^"]+)"/g, (m, a, u) => (u === v.UNSUB ? m : `${a}${esc(links.click(unesc(u)))}"`));
  if (l.preview) html = html.replace(/(<body[^>]*>)/, (b) => `${b}<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(plainName(l.preview!))}</div>`);
  if (links.pixel) html = html.replace("</body>", () => `<img src="${esc(links.pixel)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px"></body>`);
  // A plain-text copy: email without one looks more like spam
  const text = unesc(html.replace(/<(head|style)[\s\S]*?<\/\1>/g, "").replace(/<div style="display:none[\s\S]*?<\/div>/, "")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, "$2 ($1)").replace(/<br>/g, "\n").replace(/<\/(p|h1|h2|tr)>/g, "\n\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "))
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { subject: plainName(l.subject).trim(), html, text };
}
