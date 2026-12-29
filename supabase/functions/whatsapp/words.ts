// Rules shared by HQ › WhatsApp and the whatsapp function, so the page and the sender always agree.
export const FOOTER = "Reply STOP to opt out";
export const footer = (language?: string) => (language === "fr" ? "Répondez STOP pour ne plus en recevoir" : FOOTER);
const NAME = /\{\s*first[ _]?name\s*\}/gi;
export type Message = { name: string; body: string; image: string; button_text: string; button_url: string; offer_code?: string; language?: string };

// What stops a message from going to Meta, in plain words. Empty when it's fine.
export function problem(m: Message) {
  const body = m.body.trim(), n = (body.match(NAME) || []).length;
  if (!m.name.trim()) return "Give the message a name. Only you see it.";
  if (!body) return "Write the message first.";
  if (body.length > 1000) return `The message is ${body.length} letters long. WhatsApp allows 1,000.`;
  if (n > 1) return "Use {first name} only once.";
  if (/^\{\s*first[ _]?name\s*\}/i.test(body) || /\{\s*first[ _]?name\s*\}\W*$/i.test(body)) return "WhatsApp doesn't allow {first name} as the very first or last word.";
  if (/[{}]/.test(body.replace(NAME, ""))) return "Curly brackets only work for {first name}.";
  if (/\n{3,}/.test(body)) return "Leave one empty line between paragraphs, not more.";
  if (!!m.button_text.trim() !== !!m.button_url.trim()) return "A button needs both words and a link.";
  if (m.button_text.trim().length > 25) return "Button words can be 25 letters at most.";
  if (m.button_url.trim() && !/^https:\/\/[^\s{}]+\.[^\s{}]+$/i.test(m.button_url.trim())) return "The button link should start with https://";
  if (m.offer_code?.trim() && !/^[a-z0-9]{1,20}$/i.test(m.offer_code.trim())) return "An offer code can only have letters and numbers, with no spaces, 20 at most.";
  return "";
}

// "Hi there" and "Bonjour à vous" when we don't know their name
export const first = (name: string, language?: string) => name.replace(/\s+/g, " ").trim().split(" ")[0] || (language === "fr" ? "à vous" : "there");
export const fill = (body: string, name: string, language?: string) => body.replace(NAME, () => first(name, language));
export const usesName = (body: string) => body.search(NAME) >= 0;

// The message the way Meta wants it. `picture` is Meta's handle for the uploaded image.
export function toMeta(m: Message, metaName: string, picture: string) {
  const body = m.body.trim().replace(NAME, "{{1}}"), code = m.offer_code?.trim();
  const buttons = [...(m.button_text.trim() ? [{ type: "URL", text: m.button_text.trim(), url: m.button_url.trim() }] : []), ...(code ? [{ type: "COPY_CODE", example: code }] : [])];
  return {
    name: metaName, language: m.language === "fr" ? "fr" : "en", category: "MARKETING",
    components: [
      ...(picture ? [{ type: "HEADER", format: "IMAGE", example: { header_handle: [picture] } }] : []),
      { type: "BODY", text: body, ...(body.includes("{{1}}") ? { example: { body_text: [["Ama"]] } } : {}) },
      { type: "FOOTER", text: footer(m.language) },
      ...(buttons.length ? [{ type: "BUTTONS", buttons }] : []),
    ],
  };
}

export const COUNTRIES: [string, string, number][] = [["234", "Nigeria", 13], ["233", "Ghana", 12], ["255", "Tanzania", 12], ["225", "Côte d'Ivoire", 13], ["44", "United Kingdom", 12]];
// "0803 123 4567" in Nigeria → 2348031234567. Empty when it can't be a real number.
export function phone(raw: string, country: string) {
  let s = raw.replace(/[^\d+]/g, "").replace(/^00/, "+");
  if (s.startsWith("+")) s = s.slice(1);
  else if (!(s.startsWith(country) && s.length === COUNTRIES.find((c) => c[0] === country)?.[2])) s = country + (country === "225" ? s : s.replace(/^0/, ""));
  // Côte d'Ivoire went from 8 digits to 10 in January 2021: Orange numbers got 07 in front, MTN 05, Moov 01
  if (/^225[04-9]\d{7}$/.test(s)) s = `225${"456".includes(s[4]) ? "05" : "789".includes(s[4]) ? "07" : "01"}${s.slice(3)}`;
  // "+234 0803…" is a common slip
  for (const c of ["234", "233", "255", "44"]) if (s.startsWith(c + "0")) s = c + s.slice(c.length + 1);
  const known = COUNTRIES.find((c) => s.startsWith(c[0]));
  return /^[1-9]\d{8,14}$/.test(s) && (!known || s.length === known[2]) ? s : "";
}
// One person on each line: "Ama Mensah, 024 123 4567" in either order
export function people(text: string, country: string) {
  const ok = new Map<string, string>(), bad: string[] = [];
  for (const line of text.split("\n").map((x) => x.trim()).filter(Boolean)) {
    const num = line.match(/\+?[\d(][\d\s().-]{6,}\d/)?.[0] || "", p = num && phone(num, country);
    if (!p) { bad.push(line); continue; }
    const name = line.replace(num, "").replace(/[,;\t|]+/g, " ").replace(/\s+/g, " ").trim();
    if (!ok.get(p)) ok.set(p, name);
  }
  return { ok: [...ok].map(([phone, name]) => ({ phone, name })), bad };
}

export const isStop = (t: string) => /^\W*(stop|stop all|unsubscribe|opt[ -]?out|arr[eêé]t(er|ez)?)\W*$/i.test(t);
export const isStart = (t: string) => /^\W*(start|unstop)\W*$/i.test(t);
