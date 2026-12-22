// Spotlight only: cookie choice + Google Analytics (Google Tag Manager GTM-MBF8FTRT), to see which articles people read.
// Loaded by the Spotlight pages (src/pages/Spotlight.jsx) and nowhere else: not on client pages, galleries, Event Drop,
// a studio's Jovita or the website. The Google tag is NOT loaded until the visitor taps Accept; the choice is remembered
// for a year (jv_consent cookie). window.jvCookies.open() shows the banner again (Spotlight's "Cookie settings" link).
(function () {
  if (window.jvCookies) return;
  var GTM = "GTM-MBF8FTRT", KEY = "jv_consent";
  var T = {
    en: ["We use cookies to see how people use our site.", "Accept", "Reject", "Privacy"],
    fr: ["Nous utilisons des cookies pour voir comment notre site est utilisé.", "Accepter", "Refuser", "Confidentialité"],
    es: ["Usamos cookies para ver cómo se usa nuestro sitio.", "Aceptar", "Rechazar", "Privacidad"],
    pt: ["Usamos cookies para ver como o nosso site é usado.", "Aceitar", "Recusar", "Privacidade"],
    sw: ["Tunatumia vidakuzi kuona jinsi tovuti yetu inavyotumika.", "Kubali", "Kataa", "Faragha"],
  };
  function words() { return T[(document.documentElement.lang || "en").slice(0, 2)] || T.en; }
  function choice() {
    var m = document.cookie.match(/(?:^|; )jv_consent=(yes|no)/);
    if (m) return m[1];
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function remember(v) {
    var shared = /(^|\.)getjovita\.com$/.test(location.hostname) ? "; domain=.getjovita.com" : "";
    document.cookie = KEY + "=" + v + "; max-age=31536000; path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "") + shared;
    try { localStorage.setItem(KEY, v); } catch (e) { /* private mode */ }
  }
  var loaded = false;
  function loadGoogle() {
    if (loaded) return;
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtm.js?id=" + GTM;
    document.head.appendChild(s);
  }
  // Saying no after a yes: stop future loads and clear Google Analytics' own cookies on this site
  function clearGoogle() {
    document.cookie.split("; ").forEach(function (c) {
      var name = c.split("=")[0];
      if (/^_ga|^_gid|^_gat/.test(name)) {
        var gone = "=; max-age=0; path=/";
        document.cookie = name + gone;
        document.cookie = name + gone + "; domain=." + location.hostname.replace(/^www\./, "");
        if (/getjovita\.com$/.test(location.hostname)) document.cookie = name + gone + "; domain=.getjovita.com";
      }
    });
  }
  var box = null;
  function close() { if (box) { box.remove(); box = null; } }
  function decide(v) {
    remember(v);
    close();
    if (v === "yes") loadGoogle(); else clearGoogle();
  }
  function open() {
    if (box) return;
    var w = words();
    var privacy = "https://getjovita.com/privacy/#cookies";
    box = document.createElement("div");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-live", "polite");
    box.setAttribute("aria-label", "Cookies");
    box.style.cssText = "position:fixed;z-index:2147483000;left:12px;right:12px;bottom:12px;margin:0 auto;max-width:560px;" +
      "display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:12px 14px;border-radius:16px;" +
      "background:#261433;color:#FBF8FF;box-shadow:0 10px 30px rgba(38,20,51,.28);font:400 14px/1.45 Figtree,'Segoe UI',Helvetica,Arial,sans-serif";
    var p = document.createElement("p");
    p.style.cssText = "margin:0;flex:1 1 220px";
    p.appendChild(document.createTextNode(w[0] + " "));
    var a = document.createElement("a");
    a.href = privacy; a.textContent = w[3];
    a.style.cssText = "color:#FBF8FF;text-decoration:underline;text-underline-offset:3px";
    p.appendChild(a);
    var btns = document.createElement("div");
    btns.style.cssText = "display:flex;gap:8px";
    function btn(label, v, main) {
      var b = document.createElement("button");
      b.type = "button"; b.textContent = label;
      b.style.cssText = "font:700 14px/1 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;padding:10px 16px;border-radius:12px;cursor:pointer;" +
        (main ? "background:#FFB320;color:#261433;border:2px solid #FFB320" : "background:transparent;color:#FBF8FF;border:2px solid rgba(251,248,255,.55)");
      b.onclick = function () { decide(v); };
      return b;
    }
    btns.appendChild(btn(w[2], "no", false));
    btns.appendChild(btn(w[1], "yes", true));
    box.appendChild(p);
    box.appendChild(btns);
    document.body.appendChild(box);
  }
  window.jvCookies = { open: open, choice: choice };
  function start() {
    var c = choice();
    if (c === "yes") loadGoogle();
    else if (c !== "no") open();
  }
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
