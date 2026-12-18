// Who Jo reminds, and when. Plain functions (no network), so they can be tested on their own: node --test tests/
//
// The day before a shoot: from 6 pm, the photographer's own time. On the day: from 7 am until noon.
// Each goes once per shoot date (a moved shoot is reminded again), and only while something is still unticked.

export const EVE_HOUR = 18;
export const MORNING_FROM = 7;
export const MORNING_UNTIL = 12; // after noon the shoot is likely underway: no point nudging

export type Item = { id?: string; text?: string; done?: boolean };
export type Checklist = { id: string; project_id: string | null; title: string; shoot_date: string | null; items: Item[]; eve_sent_for: string | null; morning_sent_for: string | null };
export type Project = { id: string; title: string; stage: string; session_date: string | null; client_id: string };
export type Booking = { project_id: string | null; starts_at: string };

// Local date (YYYY-MM-DD) and hour in a time zone. A bad or empty zone falls back to Lagos, Jovita's home.
export function localNow(now: Date, tz: string) {
  let zone = tz || "Africa/Lagos";
  let parts: Intl.DateTimeFormatPart[];
  try { parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now); }
  catch { zone = "Africa/Lagos"; parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now); }
  const get = (k: string) => parts.find((p) => p.type === k)?.value || "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24, zone };
}
export function addDays(day: string, n: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function dayInZone(when: string, zone: string) {
  return localNow(new Date(when), zone).day;
}

// The shoot's day: the project's session date, else its first booking (in the studio's time zone)
export function shootDay(p: Project, bookings: Booking[], zone: string) {
  if (p.session_date) return String(p.session_date).slice(0, 10);
  const first = bookings.filter((b) => b.project_id === p.id && b.starts_at).map((b) => b.starts_at).sort()[0];
  return first ? dayInZone(first, zone) : "";
}
// The day a checklist is for: its project's when attached, else its own shoot_date
export function checklistDay(c: Checklist, p: Project | null, bookings: Booking[], zone: string) {
  if (c.project_id) return p ? shootDay(p, bookings, zone) : "";
  return c.shoot_date ? String(c.shoot_date).slice(0, 10) : "";
}
export const openItems = (items: Item[]) => (Array.isArray(items) ? items.filter((x) => x && !x.done && String(x.text || "").trim()) : []);

// "eve" (the day before, from 6 pm), "morning" (the day itself, 7 am to noon) or null.
// p: the project it's attached to, or null for a checklist on its own (it then uses its own shoot_date).
export function whichReminder(c: Checklist, p: Project | null, day: string, now: { day: string; hour: number }) {
  if (!day || (p && !["booked", "shooting"].includes(p.stage)) || !openItems(c.items).length) return null;
  if (day === addDays(now.day, 1) && now.hour >= EVE_HOUR && c.eve_sent_for !== day) return "eve";
  if (day === now.day && now.hour >= MORNING_FROM && now.hour < MORNING_UNTIL && c.morning_sent_for !== day) return "morning";
  return null;
}
