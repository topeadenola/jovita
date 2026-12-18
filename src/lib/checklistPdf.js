// Shoot checklist as a PDF, in the studio's own branding: their logo (on paid plans, like call sheets) and name, no Jovita.
// One shoot's list (with what's ticked so far) from the project, or the blank template from the dashboard, to print and pack.
import { tx } from "./i18n";
import { FONTS, loadFonts, loadImage } from "./invoicePdf";
import { saveFile } from "./saveFile";
import { progress } from "./checklist";

const INK = [38, 20, 51], SOFT = [94, 80, 105], FAINT = [170, 160, 178], RULE = [228, 220, 238], TICK = [91, 42, 134];

const longDay = (s) => {
  if (!s) return "";
  const d = new Date(String(s).slice(0, 10) + "T12:00:00");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
};

// items: [{ text, done? }]. shoot (optional): { title, client, day, location }
export async function checklistPdf({ items, studio, logoPath, logoUrl, shoot }) {
  const [{ jsPDF }, fonts, logo] = await Promise.all([import("jspdf"), loadFonts(), loadImage(logoPath, logoUrl)]);
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  FONTS.forEach(([f, name, style], k) => { pdf.addFileToVFS(f, fonts[k]); pdf.addFont(f, name, style); });
  const W = 210, H = 297, M = 20, R = W - M;
  const font = (f, s, c, size) => { pdf.setFont(f, s); pdf.setTextColor(...c); pdf.setFontSize(size); };
  const rule = (yy, w = 0.3) => { pdf.setDrawColor(...RULE); pdf.setLineWidth(w); pdf.line(M, yy, R, yy); };
  let y = M + 6;

  // Header: the studio's logo and name, then what this list is for
  if (logo) { const h = 14, w = Math.min(44, (logo.w / logo.h) * h); pdf.addImage(logo.data, "PNG", M, y - 4, w, h); y += 16; }
  font("Figtree", "bold", SOFT, 10.5); pdf.text((studio?.name || "").toUpperCase(), M, y, { maxWidth: R - M }); y += 12;
  font("Bricolage", "bold", INK, 26); pdf.text(tx("Shoot checklist"), M, y); y += 10;
  if (shoot?.title) { font("Figtree", "normal", INK, 15); const t = pdf.splitTextToSize([shoot.client, shoot.title].filter(Boolean).join(" · "), R - M); pdf.text(t, M, y); y += t.length * 7; }
  const meta = [longDay(shoot?.day), shoot?.location].filter(Boolean).join(" · ");
  if (meta) { font("Figtree", "normal", SOFT, 11); pdf.text(pdf.splitTextToSize(meta, R - M), M, y); y += 7; }
  if (shoot) { const pr = progress(items); font("Figtree", "normal", SOFT, 11); pdf.text(tx("{a} of {b} done", { a: pr.done, b: pr.total }), M, y); y += 4; }
  y += 4; rule(y, 0.4); y += 11;

  // The items, each with a box to tick by hand (ticked ones already checked)
  const box = 5.5;
  items.forEach((x) => {
    font("Figtree", "normal", x.done ? SOFT : INK, 12.5);
    const lines = pdf.splitTextToSize(String(x.text || ""), R - M - box - 6);
    const h = Math.max(box, lines.length * 6) + 6;
    if (y + h > H - 24) { pdf.addPage(); y = M + 4; }
    pdf.setDrawColor(...SOFT); pdf.setLineWidth(0.45);
    if (!x.done) pdf.roundedRect(M, y - 4.4, box, box, 1, 1, "S");
    else { pdf.setFillColor(...TICK); pdf.roundedRect(M, y - 4.4, box, box, 1, 1, "F"); pdf.setDrawColor(255, 255, 255); pdf.setLineWidth(0.7); pdf.line(M + 1.2, y - 1.7, M + 2.4, y - 0.4); pdf.line(M + 2.4, y - 0.4, M + 4.4, y - 3); }
    pdf.text(lines, M + box + 5, y);
    y += h - 6; rule(y); y += 8;
  });
  if (!items.length) { font("Figtree", "normal", FAINT, 12); pdf.text(tx("Nothing on this list yet."), M, y); }

  // Footer on every page: the studio's name only
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    font("Figtree", "normal", FAINT, 9);
    pdf.text(studio?.name || "", M, H - 12);
    if (pages > 1) pdf.text(`${i} / ${pages}`, R, H - 12, { align: "right" });
  }
  const what = shoot?.title ? `${shoot.client ? shoot.client + " - " : ""}${shoot.title}` : studio?.name || "";
  const name = `${tx("Shoot checklist")}${what ? " - " + what : ""}.pdf`.replace(/[\\/:*?"<>|]/g, "");
  return saveFile(pdf.output("blob"), name, "application/pdf");
}
