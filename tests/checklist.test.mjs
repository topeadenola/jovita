// Shoot checklist tests. Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ITEMS, addItem, checklistDay, checklistTitle, daysUntil, dueShoots, sortChecklists, fromTemplate, missingChecklists, moveItem, progress, removeItem, renameItem,
  shootDay, templateOf, toggleItem,
} from "../src/lib/checklist.js";
import { addDays, checklistDay as serverDay, localNow, openItems, whichReminder } from "../supabase/functions/shoot-checklist-reminders/logic.ts";

test("new studios start with the 7 default items", () => {
  assert.equal(DEFAULT_ITEMS.length, 7);
  assert.deepEqual(templateOf({}).map((x) => x.text), DEFAULT_ITEMS.map((x) => x.text));
  assert.deepEqual(templateOf({ shoot_checklist: [] }), []); // an emptied template stays empty
  assert.deepEqual(templateOf({ shoot_checklist: [{ id: "a", text: "  Spare   strap " }, { id: "b", text: "" }] }), [{ id: "a", text: "Spare strap" }]);
});

test("template edits: add, rename, reorder, delete", () => {
  let t = [{ id: "a", text: "A" }, { id: "b", text: "B" }];
  t = addItem(t, "  C ");
  assert.equal(t.length, 3);
  assert.equal(t[2].text, "C");
  assert.equal(addItem(t, "   ").length, 3, "blank items are ignored");
  t = renameItem(t, "a", "Batteries");
  assert.equal(t[0].text, "Batteries");
  t = moveItem(t, "b", -1);
  assert.deepEqual(t.map((x) => x.id), ["b", "a", t[2].id]);
  assert.equal(moveItem(t, "b", -1), t, "can't move above the top");
  t = removeItem(t, "a");
  assert.deepEqual(t.map((x) => x.text), ["B", "C"]);
});

test("a shoot's copy starts unticked and doesn't change the template", () => {
  const template = [{ id: "a", text: "A" }, { id: "b", text: "B" }];
  let items = fromTemplate(template);
  assert.ok(items.every((x) => x.done === false));
  items = toggleItem(addItem(items, "Extra for this shoot", { done: false }), "a");
  assert.equal(template.length, 2);
  assert.equal("done" in template[0], false);
  assert.deepEqual(progress(items), { done: 1, total: 3, open: 2, pct: 33 });
  assert.deepEqual(progress([]), { done: 0, total: 0, open: 0, pct: 0 });
});

test("shoot day: session date first, else the first booking", () => {
  const p = { id: "p1", session_date: null };
  const bookings = [{ project_id: "p1", starts_at: "2026-12-20T09:00:00Z" }, { project_id: "p1", starts_at: "2026-12-19T23:30:00Z" }];
  assert.equal(shootDay({ ...p, session_date: "2026-12-18" }, bookings), "2026-12-18");
  assert.equal(shootDay(p, bookings, "UTC"), "2026-12-19");
  assert.equal(shootDay(p, bookings, "Africa/Lagos"), "2026-12-20"); // 23:30 UTC is 00:30 in Lagos
  assert.equal(shootDay(p, []), "");
});

test("in-app nudge: shoots today or tomorrow with open items only", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  const projects = [
    { id: "t", stage: "booked", session_date: "2026-12-18" },
    { id: "d", stage: "booked", session_date: "2026-12-17" },
    { id: "f", stage: "booked", session_date: "2026-12-25" },
    { id: "x", stage: "delivered", session_date: "2026-12-18" },
    { id: "all", stage: "booked", session_date: "2026-12-18" },
  ];
  const open = [{ id: "1", text: "Cards", done: false }];
  const checklists = ["t", "d", "f", "x"].map((id) => ({ project_id: id, items: open })).concat({ project_id: "all", items: [{ id: "1", text: "Cards", done: true }] });
  const due = dueShoots({ projects, checklists, now, tz: "UTC" });
  assert.deepEqual(due.map((d) => [d.project.id, d.days]), [["d", 0], ["t", 1]]);
  // A checklist on its own uses its own date and title
  const solo = { id: "s", project_id: null, title: "TOE Event", shoot_date: "2026-12-18", items: open };
  const due2 = dueShoots({ projects, checklists: [...checklists, solo], now, tz: "UTC" });
  assert.ok(due2.some((d) => d.checklist.id === "s" && d.project === null && d.days === 1 && d.title === "TOE Event"));
  assert.equal(daysUntil("2026-12-18", now, "UTC"), 1);
});

test("one click adds checklists to upcoming booked projects that have none", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  const projects = [
    { id: "a", stage: "booked", session_date: "2026-12-20" },
    { id: "b", stage: "booked", session_date: "2026-12-01" }, // past
    { id: "c", stage: "inquiry", session_date: "2026-12-20" },
    { id: "d", stage: "shooting", session_date: "2026-12-17" }, // today
    { id: "e", stage: "booked", session_date: "2026-12-21" }, // has one
  ];
  const missing = missingChecklists({ projects, checklists: [{ project_id: "e" }], now, tz: "UTC" });
  assert.deepEqual(missing.map((p) => p.id), ["a", "d"]);
});

test("email reminders: 6 pm the day before, 7 am to noon on the day, once per date", () => {
  const p = { id: "p", title: "Wedding", stage: "booked", session_date: "2026-12-18", client_id: "c" };
  const c = { id: "k", project_id: "p", items: [{ text: "Cards", done: false }], eve_sent_for: null, morning_sent_for: null };
  const at = (day, hour) => ({ day, hour });
  assert.equal(whichReminder(c, p, "2026-12-18", at("2026-12-17", 17)), null, "too early");
  assert.equal(whichReminder(c, p, "2026-12-18", at("2026-12-17", 18)), "eve");
  assert.equal(whichReminder({ ...c, eve_sent_for: "2026-12-18" }, p, "2026-12-18", at("2026-12-17", 20)), null, "already sent");
  assert.equal(whichReminder({ ...c, eve_sent_for: "2026-12-11" }, p, "2026-12-18", at("2026-12-17", 20)), "eve", "a moved shoot is reminded again");
  assert.equal(whichReminder(c, p, "2026-12-18", at("2026-12-18", 6)), null);
  assert.equal(whichReminder(c, p, "2026-12-18", at("2026-12-18", 7)), "morning");
  assert.equal(whichReminder(c, p, "2026-12-18", at("2026-12-18", 12)), null, "not after noon");
  assert.equal(whichReminder({ ...c, items: [{ text: "Cards", done: true }] }, p, "2026-12-18", at("2026-12-17", 19)), null, "all ticked");
  assert.equal(whichReminder(c, { ...p, stage: "delivered" }, "2026-12-18", at("2026-12-17", 19)), null);
  assert.deepEqual(openItems([{ text: "A", done: false }, { text: " ", done: false }, { text: "B", done: true }]).map((x) => x.text), ["A"]);
});

test("time zones: the photographer's own clock", () => {
  const now = new Date("2026-12-17T17:30:00Z");
  assert.deepEqual(localNow(now, "Africa/Lagos"), { day: "2026-12-17", hour: 18, zone: "Africa/Lagos" });
  assert.deepEqual(localNow(now, "Europe/London"), { day: "2026-12-17", hour: 17, zone: "Europe/London" });
  assert.equal(localNow(now, "Not/AZone").zone, "Africa/Lagos");
  assert.equal(localNow(new Date("2026-12-17T23:30:00Z"), "Africa/Lagos").day, "2026-12-18");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("titles, standalone checklists and attaching", () => {
  const projects = [{ id: "p", title: "Wedding", stage: "booked", session_date: "2026-12-20" }];
  const solo = { id: "a", project_id: null, title: "TOE Event", shoot_date: "2026-12-19" };
  const attached = { id: "b", project_id: "p", title: "", shoot_date: "2026-01-01" };
  assert.equal(checklistTitle(solo, projects), "TOE Event");
  assert.equal(checklistTitle(attached, projects), "Wedding", "untitled ones take the project's title");
  assert.equal(checklistDay(solo, projects), "2026-12-19");
  assert.equal(checklistDay(attached, projects), "2026-12-20", "attached ones follow the project's date, not their own");
  assert.equal(checklistDay({ project_id: null, shoot_date: null }, projects), "");
  const now = new Date("2026-12-17T10:00:00Z");
  const undated = { id: "u", project_id: null, title: "Gear list", shoot_date: null, created_at: "2026-12-01" };
  const past = { id: "x", project_id: null, title: "Old", shoot_date: "2026-12-01" };
  assert.deepEqual(sortChecklists([undated, past, attached, solo], projects, [], now, "UTC").map((c) => c.id), ["a", "b", "u", "x"]);
  // A project can carry several checklists: "Add to all" only counts projects with none
  assert.equal(missingChecklists({ projects, checklists: [attached], now, tz: "UTC" }).length, 0);
  assert.equal(missingChecklists({ projects, checklists: [solo], now, tz: "UTC" }).length, 1, "a loose checklist doesn't count for the project");
});

test("server: standalone checklists are reminded by their own date", () => {
  const solo = { id: "s", project_id: null, title: "TOE Event", shoot_date: "2026-12-18", items: [{ text: "Cards", done: false }], eve_sent_for: null, morning_sent_for: null };
  assert.equal(serverDay(solo, null, [], "UTC"), "2026-12-18");
  assert.equal(whichReminder(solo, null, "2026-12-18", { day: "2026-12-17", hour: 19 }), "eve");
  assert.equal(serverDay({ ...solo, project_id: "p" }, null, [], "UTC"), "", "attached to a project that's not booked: no date, no reminder");
});
