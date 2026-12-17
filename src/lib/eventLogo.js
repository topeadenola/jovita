// Event Drop only: the event's logo (or a line of text) put into each photo file, in the browser, before it's uploaded,
// so the photo guests see, download and share carries it. Used by src/pages/Events.jsx and nothing else.
// It reads the gallery watermark's position names (WM_POS) but changes nothing about gallery watermarks.
import { logoUrl } from "../components/StudioLogo";

// Where the mark sits, as x and y from 0 to 1: 0 is the left (top) edge, 1 the right (bottom) edge, and the mark always
// stays inside the photo. The quick spots are fixed points; pos "custom" uses wm.x and wm.y, set by dragging on the preview.
export const PRESET_XY = { tl: [0.04, 0.04], tr: [0.96, 0.04], bl: [0.04, 0.96], br: [0.96, 0.96], center: [0.5, 0.5] };
const clamp01 = (v) => Math.min(1, Math.max(0, Number(v)));
export function wmXY(wm) {
  if (wm?.pos === "custom" && Number.isFinite(Number(wm.x)) && Number.isFinite(Number(wm.y))) return [clamp01(wm.x), clamp01(wm.y)];
  return PRESET_XY[wm?.pos] || PRESET_XY.br;
}
export const wmSize = (wm) => Math.min(80, Math.max(5, Number(wm?.size) || 22));
export const wmAlpha = (wm) => Math.min(95, Math.max(8, Number(wm?.opacity) || 55)) / 100;
export const wmActive = (wm) => !!wm && (wm.kind === "text" || (wm.kind === "logo" && !!wm.logo_path));
export { logoUrl };

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// The text as a small SVG picture (white with a soft dark outline, readable on light and dark photos). Same look as gallery text watermarks.
export function textSvgData(text, tile) {
  const t = String(text || "").slice(0, 60) || "©";
  const w = Math.max(120, t.length * 26 + 40), h = 64;
  const pad = tile ? 60 : 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w + pad}" height="${h + pad}" viewBox="0 0 ${w + pad} ${h + pad}"><defs><filter id="s" x="-10%" y="-40%" width="120%" height="180%"><feDropShadow dx="0" dy="1.5" stdDeviation="2.5" flood-color="#000" flood-opacity="0.55"/></filter></defs><text filter="url(#s)" x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="40" fill="#ffffff" stroke="#000000" stroke-opacity="0.35" stroke-width="1.5"${tile ? ` transform="rotate(-24 ${(w + pad) / 2} ${(h + pad) / 2})"` : ""}>${esc(t)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
export const markSrc = (wm, studioName = "", tile = false) => (wm.kind === "logo" ? logoUrl(wm.logo_path) : textSvgData(wm.text || studioName, tile));

// Preview style for "Repeat across": the mark as a repeated background (sizes as burnMark draws them)
export function tileStyle(wm, studioName = "") {
  if (!wmActive(wm)) return null;
  return {
    backgroundImage: `url("${markSrc(wm, studioName, true)}")`, backgroundPosition: "0 0", backgroundRepeat: "space",
    backgroundSize: `${Math.max(12, wmSize(wm) * 0.8)}% auto`, opacity: wmAlpha(wm),
  };
}

const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Couldn't read the logo picture")); i.src = src; });

// Get the mark ready once per batch: a canvas copy of the logo (or text), at up to 2,000 px so it stays sharp on big photos
export async function loadMark(wm, studioName = "") {
  if (!wmActive(wm)) return null;
  let src, vector = true, made = "";
  if (wm.kind === "logo") {
    const r = await fetch(logoUrl(wm.logo_path), { mode: "cors" }).catch(() => null);
    if (!r?.ok) throw new Error("Couldn't load the logo. Check your connection and try again.");
    const blob = await r.blob();
    vector = /svg/.test(blob.type);
    src = made = URL.createObjectURL(blob);
  } else src = textSvgData(wm.text || studioName, wm.pos === "tile");
  try {
    const img = await loadImg(src);
    const w = img.naturalWidth || 600, h = img.naturalHeight || 600; // an SVG with no size of its own: draw it square
    const k = vector ? 2000 / Math.max(w, h) : Math.min(1, 2000 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return { pic: c, wm };
  } finally { if (made) URL.revokeObjectURL(made); }
}

// Draw the mark onto a W×H photo: width = size % of the photo's width, at (x, y) as wmXY says, or repeated with even gaps
function drawMark(ctx, W, H, mark) {
  const { pic, wm } = mark;
  const tile = wm.pos === "tile";
  const size = wmSize(wm);
  const lw = (W * (tile ? Math.max(12, size * 0.8) : size)) / 100, lh = (lw * pic.height) / pic.width;
  ctx.save();
  ctx.globalAlpha = wmAlpha(wm);
  ctx.imageSmoothingQuality = "high";
  if (tile) {
    const spots = (room, s) => { const n = Math.max(1, Math.floor(room / s)); const gap = n > 1 ? (room - n * s) / (n - 1) : 0; return Array.from({ length: n }, (_, i) => (n > 1 ? i * (s + gap) : (room - s) / 2)); };
    for (const y of spots(H, lh)) for (const x of spots(W, lw)) ctx.drawImage(pic, x, y, lw, lh);
  } else {
    const [x, y] = wmXY(wm);
    ctx.drawImage(pic, (W - lw) * x, (H - lh) * y, lw, lh);
  }
  ctx.restore();
}

// A new copy of the photo with the mark in it. Keeps the file name and type (JPEG stays JPEG at 92% quality, PNG stays PNG).
// The browser turns the photo the right way up first. Camera details (EXIF, including location) don't carry over.
// Very large photos (over 8,000 px on the long edge) are scaled to 8,000 px so every browser can handle them.
export async function burnMark(file, mark) {
  if (!mark) return file;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 8000 / Math.max(bmp.width, bmp.height));
  const W = Math.round(bmp.width * k), H = Math.round(bmp.height * k);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.drawImage(bmp, 0, 0, W, H);
  bmp.close?.();
  drawMark(ctx, W, H, mark);
  const type = /png$/i.test(file.type) || /\.png$/i.test(file.name) ? "image/png" : /webp$/i.test(file.type) || /\.webp$/i.test(file.name) ? "image/webp" : "image/jpeg";
  const blob = await new Promise((ok) => c.toBlob(ok, type, 0.92));
  c.width = c.height = 0; // free the memory straight away (big photos, several at once)
  if (!blob) throw new Error("Couldn't add the logo to this photo");
  return new File([blob], file.name, { type, lastModified: file.lastModified });
}
