// app.getjovita.com: the Jovita app (static files) plus one route, /dl/<file>?name=IMG_0123.jpg,
// which downloads a gallery original from Cloudflare R2 with its own file name. Everything else is the app.
// Only /dl/*, /oauth/* and /n/* run this script (run_worker_first in wrangler.jsonc); app pages are served as plain files.

// Newsletter links, on Jovita's own address: /n/o/<person> counts an open, /n/c/<person> a click, /n/u/<person> unsubscribes.
// Unsubscribing asks first, because email scanners open every link by themselves.
const LETTER = "https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/newsletter";
const page = (title, body) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Jovita</title><link rel="icon" href="/favicon.svg"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:400 17px/1.6 Figtree,system-ui,sans-serif;color:#16161A;background:#fff}main{max-width:420px;padding:32px 24px}h1{margin:0 0 12px;font-size:32px;line-height:1.15;letter-spacing:-.6px;font-weight:600}p{margin:0 0 24px;color:#3A3A40}button{font:600 16px/1 inherit;font-family:inherit;padding:17px 28px;border:0;background:#261433;color:#fff;cursor:pointer}</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
async function letter(req, url) {
  const [, , kind, id = ""] = url.pathname.split("/");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.redirect("https://getjovita.com", 302);
  if (kind === "o") return fetch(`${LETTER}?open=${id}`);
  if (kind === "c") return fetch(`${LETTER}?click=${id}&s=${encodeURIComponent(url.searchParams.get("s") || "")}&u=${encodeURIComponent(url.searchParams.get("u") || "")}`, { redirect: "manual" });
  if (kind !== "u") return Response.redirect("https://getjovita.com", 302);
  if (req.method !== "POST") return page("Unsubscribe?", "<p>You won't get newsletters from Jovita any more. Emails about your own account still come.</p><form method=\"post\"><button>Unsubscribe</button></form>");
  const r = await fetch(`${LETTER}?unsubscribe=${id}`, { method: "POST" });
  return r.ok ? page("You're unsubscribed", "<p>You won't get any more newsletters from us. You can close this page.</p>") : page("That didn't work", "<p>Please try again in a minute, or email hello@getjovita.com and we'll do it for you.</p>");
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Google sign-in comes back here (an address on Jovita's own domain, which Google's app review requires),
    // and is passed straight on to the google-calendar function with the same code and state.
    if (url.pathname === "/oauth/google") return Response.redirect(`https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/google-calendar${url.search}`, 302);
    if (url.pathname.startsWith("/n/")) return letter(req, url);
    if (!url.pathname.startsWith("/dl/")) return env.ASSETS.fetch(req);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const key = url.pathname.slice(4).split("/").map(decodeURIComponent).join("/");
    if (!key || key.includes("..")) return new Response("Not found", { status: 404 });
    const obj = await env.MEDIA.get(key, { range: req.headers });
    if (!obj) return new Response("Not found", { status: 404 });
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set("etag", obj.httpEtag);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, max-age=3600");
    headers.set("x-robots-tag", "noindex, nofollow");
    headers.set("x-content-type-options", "nosniff");
    const name = (url.searchParams.get("name") || key.split("/").pop()).replace(/["\\\r\n]/g, "");
    headers.set("content-disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    let status = 200;
    if (obj.range && req.headers.has("range")) {
      const { offset = 0, length = obj.size - offset } = obj.range;
      headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
      headers.set("content-length", String(length));
      status = 206;
    } else headers.set("content-length", String(obj.size));
    return new Response(req.method === "HEAD" ? null : obj.body, { status, headers });
  },
};
