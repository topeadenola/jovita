// A gallery's link name. Two galleries in one studio can't share one, so a taken name gets -2, -3… (max 48 characters)
export const slugify = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 48);
export function freeSlug(want, taken) {
  const base = slugify(want);
  if (!base) return "";
  const used = new Set(taken);
  for (let n = 1; ; n++) { const end = n > 1 ? `-${n}` : "", s = base.slice(0, 48 - end.length) + end; if (!used.has(s)) return s; }
}
