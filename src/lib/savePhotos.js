// Saving gallery photos into the phone's Photos app.
//
// iPhone / iPad: a normal download lands in the Files app, and a zip can't go into Photos at all. The share sheet can:
// it offers "Save Image" / "Save N Images", which puts them straight into Photos. So on iPhone and iPad, photos are
// handed to the share sheet instead.
// Android: a normal download already shows up in the Gallery / Photos app, so Android keeps downloading as before.
// Computers keep the normal download and the zip.
//
// The share sheet only opens straight after a tap. If getting the photo took too long, a small "ready" box asks for
// one more tap (FileReady in saveFile.jsx).
import { mediaUrl } from "./media";
import { askToSave } from "./saveFile";
import { tx, txn } from "./i18n";

export const IPHONE = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
const RAW = /\.(cr2|cr3|nef|arw|dng|raf|rw2|orf|srw|pef)$/i;
// Photos and videos can go into Photos; RAW files can't (they stay normal downloads)
export const photosAppOk = (p) => !!p?.path && !RAW.test(p.path);
export const BATCH = 30; // photos handed over per tap: plenty for one go, and gentle on the phone's memory

const canShareFiles = (files) => { try { return !!navigator.canShare?.({ files }); } catch { return false; } };
// Use the Photos route on iPhone/iPad when the browser can share files (Safari 15+, Chrome on iOS)
export const usePhotosApp = () => IPHONE() && typeof File !== "undefined" && canShareFiles([new File([""], "x.jpg", { type: "image/jpeg" })]);

// The original file, through /dl/ on the page's own address (the media address only lets the Jovita app read files)
export async function photoFile(p) {
  const enc = String(p.path).split("/").map(encodeURIComponent).join("/");
  for (const u of [`${location.origin}/dl/${enc}`, mediaUrl(p.path)]) {
    try {
      const r = await fetch(u);
      if (!r.ok) continue;
      const b = await r.blob();
      if (!/^(image|video)\//.test(b.type)) continue; // the app page itself, when /dl/ isn't there (local testing)
      const ext = b.type.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
      return new File([b], p.name || `photo.${ext}`, { type: b.type });
    } catch { /* try the next address */ }
  }
  throw new Error(tx("Couldn't get this photo. Check your connection and try again."));
}

// Hand files to the share sheet. → "saved" | "cancelled" | "ask" (the ready box is showing)
export async function toPhotos(files, label) {
  try { await navigator.share({ files }); return "saved"; }
  catch (e) {
    if (e?.name === "AbortError") return "cancelled";
    askToSave({ files, title: label, button: tx("Save to Photos") });
    return "ask";
  }
}

// Several photos: fetched in batches of 30, each batch handed over with one tap
export async function manyToPhotos(list, onProgress) {
  const todo = list.filter(photosAppOk);
  for (let start = 0; start < todo.length; start += BATCH) {
    const part = todo.slice(start, start + BATCH);
    const files = [];
    for (const p of part) {
      try { files.push(await photoFile(p)); } catch { /* skip one that won't load */ }
      onProgress?.(start + files.length, todo.length);
    }
    if (!files.length) continue;
    const label = todo.length > BATCH
      ? tx("Photos {a}–{b} of {n} are ready", { a: start + 1, b: start + part.length, n: todo.length })
      : txn(files.length, "{n} photo is ready", "{n} photos are ready");
    // Always a fresh tap: fetching takes longer than the phone allows after the first one
    const done = await new Promise((resolve) => askToSave({ files, title: label, button: tx("Save to Photos"), onDone: resolve }));
    if (done === "cancelled") return "cancelled";
  }
  return "saved";
}
