// What a new studio has done so far. Example data (clients at example.com / example.co.uk) is left out.
export function firstWin({ clients = [], invoices = [], galleries = [] }) {
  const sample = new Set(clients.filter((c) => /@example\.(com|co\.uk)$/i.test(c.email || "")).map((c) => c.id));
  const real = (x) => !sample.has(x.client_id);
  const inv = invoices.filter(real), gal = galleries.filter(real);
  return {
    client: clients.some((c) => !sample.has(c.id)) || inv.length + gal.length > 0,
    made: inv.length + gal.length > 0,
    sent: inv.some((i) => i.status && i.status !== "draft") || gal.some((g) => g.status && g.status !== "draft"),
    draftInvoice: inv.find((i) => i.status === "draft") || null,
    draftGallery: gal.find((g) => g.status === "draft") || null,
  };
}
