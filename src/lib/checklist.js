// Shoot checklist: the studio's template (studios.shoot_checklist) and each booked project's own copy (shoot_checklists).
// Plain functions only (no React, no translations), so they can be tested on their own: node --test tests/
// Items: template [{ id, text }], a shoot's copy [{ id, text, done }].

// The same defaults as update 43 (used if the studio has no template yet, e.g. before the update is run)
export const DEFAULT_ITEMS = [
  { id: "batteries", text: "Batteries charged" },
  { id: "cards", text: "Memory cards formatted" },
  { id: "lenses", text: "Lenses cleaned" },
  { id: "flash", text: "Flashes and triggers packed" },
  { id: "callsheet", text: "Call sheet checked" },
  { id: "confirm", text: "Client contact and location confirmed" },
  { id: "backup", text: "Backup gear packed" },
];
export const MAX_TEMPLATE = 60;
export const MAX_ITEMS = 80;
export const MAX_TEXT = 120;

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const cleanText = (t) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);

// The studio's template, tidy: an array of { id, text } with no blanks
export function templateOf(studio) {
  const t = studio?.shoot_checklist;
  if (!Array.isArray(t)) return DEFAULT_ITEMS.map((x) => ({ ...x }));
  return t.map((x) => ({ id: String(x?.id || newId()), text: cleanText(x?.text) })).filter((x) => x.text);
}

// A fresh copy of the template for one shoot: every item unticked
export const fromTemplate = (template) => template.map((x) => ({ id: x.id, text: x.text, done: false }));

// Template edits (each returns a new array)
export function addItem(list, text, extra = {}) {
  const t = cleanText(text);
  if (!t) return list;
  return [...list, { id: newId(), text: t, ...extra }];
}
export const renameItem = (list, id, text) => list.map((x) => (x.id === id ? { ...x, text: cleanText(text) } : x));
export const removeItem = (list, id) => list.filter((x) => x.id !== id);
export const toggleItem = (list, id) => list.map((x) => (x.id === id ? { ...x, done: !x.done } : x));
export function moveItem(list, id, by) {
  const i = list.findIndex((x) => x.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// "5 of 8 done"
export function progress(items) {
  const list = Array.isArray(items) ? items : [];
  const done = list.filter((x) => x.done).length;
  return { done, total: list.length, open: list.length - done, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
}
export const openItems = (items) => (Array.isArray(items) ? items.filter((x) => !x.done) : []);

// The day of the shoot, as YYYY-MM-DD in the photographer's own time: the project's session date, else its first booking
export function shootDay(project, bookings = [], tz) {
  if (project?.session_date) return String(project.session_date).slice(0, 10);
  const first = bookings.filter((b) => b.project_id === project?.id && b.starts_at).map((b) => b.starts_at).sort()[0];
  return first ? dayIn(first, tz) : "";
}
// A moment as YYYY-MM-DD in a time zone (the browser's own when tz is left out)
export function dayIn(when, tz) {
  const d = new Date(when);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (k) => parts.find((p) => p.type === k)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
// Whole days from today to a YYYY-MM-DD day (0 today, 1 tomorrow, -1 yesterday)
export function daysUntil(day, now = new Date(), tz) {
  if (!day) return null;
  const today = dayIn(now, tz);
  return Math.round((Date.parse(day + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 864e5);
}

// Projects that are still to come (or today) and still being prepared for
export const isUpcoming = (project, bookings, now = new Date(), tz) => {
  if (!project || !["booked", "shooting"].includes(project.stage)) return false;
  const d = daysUntil(shootDay(project, bookings, tz), now, tz);
  return d !== null && d >= 0;
};

// Jo's in-app reminder: shoots today or tomorrow that still have unticked items, soonest first
export function dueShoots({ projects = [], checklists = [], bookings = [], now = new Date(), tz } = {}) {
  const byProject = new Map(checklists.map((c) => [c.project_id, c]));
  return projects
    .filter((p) => ["booked", "shooting"].includes(p.stage) && byProject.has(p.id))
    .map((p) => {
      const day = shootDay(p, bookings, tz);
      const c = byProject.get(p.id);
      return { project: p, checklist: c, day, days: daysUntil(day, now, tz), open: openItems(c.items) };
    })
    .filter((x) => (x.days === 0 || x.days === 1) && x.open.length)
    .sort((a, b) => a.days - b.days || (a.day < b.day ? -1 : 1));
}

// Upcoming booked projects with no checklist yet (made before update 43): "Add to all" on the dashboard
export function missingChecklists({ projects = [], checklists = [], bookings = [], now = new Date(), tz } = {}) {
  const has = new Set(checklists.map((c) => c.project_id));
  return projects.filter((p) => !has.has(p.id) && isUpcoming(p, bookings, now, tz));
}

// The time zone of this laptop or phone, saved on the studio so Jo's emails go out at the photographer's 6 pm and 7 am
export const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };
