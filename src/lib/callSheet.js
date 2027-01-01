// Call sheets: who's on the shoot, where, when, and the day's schedule.
// Stored on the project (projects.call_sheet). The client can fill in the vendors' names and phones on their
// client page (only the rows that aren't locked); the crew gets a view-only link (/cs/<call_sheet_token>).
import { tx } from "./i18n";
import { FONTS, loadFonts, loadImage } from "./invoicePdf";
import { saveFile } from "./saveFile";
import { studioBase } from "./links";

export const DEFAULT_ROLES = ["Stylist", "Make-up", "Gele", "Agency"];
export const DEFAULT_NOTE = "Please note that while this schedule is a guideline, it is subject to change based on the flow of the day. Let's all endeavour to stick to these timings as closely as possible to ensure we make the most of our time together.";
const rid = () => Math.random().toString(36).slice(2, 10);

// A fresh call sheet for a project, from what Jovita already knows plus the studio's usual details
export function newSheet({ studio, client, project, booking }) {
  const d = studio?.call_sheet_defaults || {};
  const time = booking?.starts_at ? new Date(booking.starts_at).toTimeString().slice(0, 5) : "";
  return {
    shared: false,
    heading: project?.title || "",
    call_time: time,
    location: booking?.location || client?.address || "",
    contact: d.contact || "",
    crew: [
      { id: "photographer", role: tx("Photographer"), name: d.photographer || studio?.owner_first_name || "", phone: d.photographer_phone || d.contact || "", locked: true },
      { id: "client", role: tx("Client"), name: client?.name || "", phone: client?.phone || "", locked: true },
      ...(d.roles?.length ? d.roles : DEFAULT_ROLES.map((r) => tx(r))).map((role) => ({ id: rid(), role, name: "", phone: "" })),
    ],
    schedule: [{ id: rid(), time, label: tx("First look") }, { id: rid(), time: "", label: tx("Wrap up") }],
    note: d.note ?? tx(DEFAULT_NOTE),
  };
}
export const newRow = (extra) => ({ id: rid(), ...extra });

// What the studio usually uses, remembered for the next call sheet
export const defaultsFrom = (s) => {
  const ph = s.crew.find((r) => r.id === "photographer");
  return { contact: s.contact || "", photographer: ph?.name || "", photographer_phone: ph?.phone || "", note: s.note || "", roles: s.crew.filter((r) => !r.locked && r.role.trim()).map((r) => r.role.trim()) };
};

export const crewLink = (token) => `${studioBase()}/cs/${token}`;

// "14:30" → "2:30 PM", always 12-hour with AM / PM
export function ftime12(t) {
  if (!/^\d{1,2}:\d{2}/.test(t || "")) return t || "";
  const [h, m] = t.split(":").map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}
export function fdateLong(s) {
  if (!s) return tx("Date to be set");
  return new Date(String(s).slice(0, 10) + "T00:00:00").toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

// The PDF, laid out like a classic call sheet
const INK = [38, 20, 51], SOFT = [94, 80, 105], FAINT = [190, 182, 200], RULE = [38, 20, 51];
export async function callSheetPdf({ sheet, project, studio, logoPath, logoUrl }) {
  const [{ jsPDF }, fonts, logo] = await Promise.all([import("jspdf"), loadFonts(), loadImage(logoPath, logoUrl)]);
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  FONTS.forEach(([f, name, style], k) => { pdf.addFileToVFS(f, fonts[k]); pdf.addFont(f, name, style); });
  const W = 210, H = 297, M = 20, R = W - M;
  const font = (f, s, c, size) => { pdf.setFont(f, s); pdf.setTextColor(...c); pdf.setFontSize(size); };
  const rule = (yy, w = 0.3) => { pdf.setDrawColor(...RULE); pdf.setLineWidth(w); pdf.line(M, yy, R, yy); };
  let y = M + 6;
  const room = (h) => { if (y + h > H - 40) { pdf.addPage(); y = M; } };

  // Header: "Call Sheet" large and light, studio name beside it, then the production name
  font("Figtree", "normal", FAINT, 40); pdf.text(tx("Call Sheet"), M, y + 10);
  const cw = pdf.getTextWidth(tx("Call Sheet"));
  if (logo) { const h = 12, w = Math.min(36, (logo.w / logo.h) * h); pdf.addImage(logo.data, "PNG", R - w, y, w, h); }
  font("Figtree", "normal", SOFT, 11); pdf.text((studio?.name || "").toUpperCase(), M + cw + 4, y + 10, { maxWidth: R - (M + cw + 4) - (logo ? 40 : 0) });
  y += 22;
  font("Figtree", "normal", INK, 22);
  const head = pdf.splitTextToSize(sheet.heading || project?.title || "", R - M);
  pdf.text(head, M, y); y += head.length * 9 + 3;
  rule(y, 0.4); y += 10;

  // Date, location, time, contact
  const kv = (k, v) => { if (!v) return; font("Figtree", "bold", SOFT, 11); pdf.text(`${k}:`, M, y); const kw = pdf.getTextWidth(`${k}: `); font("Figtree", "normal", SOFT, 11); const lines = pdf.splitTextToSize(String(v), R - M - kw); pdf.text(lines, M + kw, y); y += 7 * lines.length; };
  kv(tx("DATE"), fdateLong(project?.session_date));
  kv(tx("LOCATION"), (sheet.location || "").toUpperCase());
  kv(tx("TIME"), ftime12(sheet.call_time));
  kv(tx("STUDIO CONTACT"), sheet.contact);
  y += 2; rule(y); y += 9;

  // Team: three to a row
  const crew = (sheet.crew || []).filter((r) => r.role || r.name);
  if (crew.length) {
    font("Figtree", "bold", INK, 10); pdf.text(tx("TEAM / TALENT"), M, y); y += 2.5; rule(y); y += 8;
    const cols = 3, colW = (R - M) / cols;
    for (let i = 0; i < crew.length; i += cols) {
      room(20);
      let tall = 0;
      crew.slice(i, i + cols).forEach((r, k) => {
        const x = M + k * colW, w = colW - 4; let yy = y;
        font("Figtree", "bold", SOFT, 9.5); pdf.text((r.role || "").toUpperCase(), x, yy, { maxWidth: w }); yy += 5;
        font("Figtree", "normal", r.name ? INK : FAINT, 10.5); const nm = pdf.splitTextToSize(r.name || "—", w); pdf.text(nm, x, yy); yy += 5 * nm.length;
        if (r.phone) { font("Figtree", "normal", SOFT, 10); pdf.text(r.phone, x, yy); yy += 5; }
        if (r.call_time) { font("Figtree", "bold", SOFT, 9.5); pdf.text(`${tx("CALL")} ${ftime12(r.call_time)}`, x, yy); yy += 5; }
        tall = Math.max(tall, yy - y);
      });
      y += tall + 6;
    }
  }

  // Schedule
  const sched = (sheet.schedule || []).filter((r) => r.time || r.label);
  if (sched.length) {
    room(20);
    y += 2; font("Figtree", "bold", INK, 10); pdf.text(tx("SCHEDULE"), M, y); y += 2.5; rule(y); y += 9;
    sched.forEach((r) => {
      font("Figtree", "normal", SOFT, 11); const lines = pdf.splitTextToSize(r.label || "", R - M - 50);
      room(lines.length * 6 + 6);
      pdf.text(ftime12(r.time), M, y);
      font("Figtree", "normal", INK, 11); pdf.text(lines, M + 50, y);
      y += lines.length * 6 + 6;
    });
  }

  // The note sits at the foot of the last page
  if (sheet.note) {
    font("Figtree", "normal", INK, 10.5);
    const lines = pdf.splitTextToSize(sheet.note, R - M);
    const ny = Math.max(y + 8, H - 22 - lines.length * 5);
    if (ny + lines.length * 5 > H - 12) { pdf.addPage(); pdf.text(lines, M, H - 22 - lines.length * 5); }
    else pdf.text(lines, M, ny);
  }
  const name = `${tx("Call sheet")} - ${(sheet.heading || project?.title || "shoot").replace(/[\\/:*?"<>|]/g, "")}.pdf`;
  return saveFile(pdf.output("blob"), name, "application/pdf");
}
