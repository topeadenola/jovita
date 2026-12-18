import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "./supabase";
import { DataProvider, useData } from "./lib/data";
import Shell from "./components/Shell";
import Auth, { NewPassword } from "./pages/Auth";
import { TwoStepGate, needsCode } from "./components/TwoStep";
import Portal from "./pages/Portal";
import Today from "./pages/Today";
import Inbox from "./pages/Inbox";
import Clients from "./pages/Clients";
import Projects from "./pages/Projects";
import Bookings from "./pages/Bookings";
import Calendar from "./pages/Calendar";
import Money from "./pages/Money";
import Galleries from "./pages/Galleries";
import Settings from "./pages/Settings";
import { tx } from "./lib/i18n";
import { useLang } from "./components/Lang";
import Onboarding from "./pages/Onboarding";
import ClientGallery from "./pages/ClientGallery";
import StudioSite from "./pages/StudioSite";
import InvoiceView from "./pages/InvoiceView";
import CallSheetPage from "./pages/CallSheetPage";
import { onStudioHost } from "./lib/links";
import { SpotlightList, SpotlightPost } from "./pages/Spotlight";
import { LeaveGuard } from "./lib/unsaved";
import { applyTheme, getSaved } from "./lib/theme";
import { EventsList, EventPage, DropPage, EditorJoin } from "./pages/Events";
import { EventJoin, EventMine } from "./pages/EventGuest";

function Studio() {
  const { loading, error, studio } = useData();
  const { lang, change } = useLang();
  // The studio's saved language wins over location, unless this browser picked one
  useEffect(() => { if (studio?.language && studio.language !== lang) change(studio.language, { persist: false, auto: true }); }, [studio?.language]); // eslint-disable-line react-hooks/exhaustive-deps
  // The studio's appearance follows you between devices
  useEffect(() => { if (studio?.theme && studio.theme !== getSaved()) applyTheme(studio.theme); }, [studio?.theme]);
  const go = useNavigate();
  useEffect(() => {
    if (loading) return;
    let to = null; try { to = sessionStorage.getItem("jovita-after-login"); sessionStorage.removeItem("jovita-after-login"); } catch { /* ignore */ }
    if (to && /^\/events\/join\/[0-9a-f-]{36}$/i.test(to)) go(to, { replace: true });
    // "Choose Studio" on getjovita.com: straight to the payment step after signing in
    if (to && /^\/settings\?tab=plan&buy=(pro|studio)(&cycle=(month|year))?(&lang=[a-z]{2})?$/.test(to)) go(to, { replace: true });
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return <div className="loading">{tx("Loading your studio…")}</div>;
  if (error) return <div className="loading"><p className="err">{error}</p></div>;
  if (studio.suspended) return <div className="loading"><div className="empty"><b style={{ color: "var(--ink)" }}>{tx("Your studio is paused")}</b><p>{tx("Please contact Jovita support to switch it back on. Your clients' links still work.")}</p><button className="btn btn-secondary" onClick={() => supabase.auth.signOut({ scope: "local" })}>{tx("Sign out")}</button></div></div>;
  if (!studio.onboarded) return <Onboarding />;
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Today />} />
        <Route path="/inbox" element={<Inbox />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/bookings" element={<Bookings />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/money" element={<Money />} />
        <Route path="/accounting" element={<Navigate to="/money" replace />} />
        <Route path="/galleries" element={<Galleries />} />
        <Route path="/events" element={<EventsList />} />
        <Route path="/events/join/:token" element={<EditorJoin />} />
        <Route path="/events/:id" element={<EventPage />} />
        <Route path="/events/:id/drop" element={<DropPage />} />
        <Route path="/templates" element={<Navigate to="/settings?tab=templates" replace />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

// The website lives at getjovita.com (public/landing). Website pages opened on the app address go there, signed in or not.
const onLive = () => /getjovita\.com$/.test(location.hostname);
export const siteUrl = (path = "/") => (onLive() ? "https://getjovita.com" + path : "/landing" + path + (path.endsWith("/") ? "index.html" : ""));
function ToSite() {
  const { pathname } = useLocation();
  useEffect(() => { window.location.replace(pathname.startsWith("/pricing") ? siteUrl("/") + "?site=1#pricing" : siteUrl(pathname.replace(/\/?$/, "/"))); }, [pathname]);
  return <div className="loading">{tx("Loading…")}</div>;
}

// Signed out: the home page is the Jovita landing page (public/landing), with Sign in and Start free
function SignedOut() {
  const { pathname, search } = useLocation();
  useEffect(() => { markSignedIn(false); if (pathname === "/") window.location.replace(siteUrl("/")); if (pathname.startsWith("/admin")) window.location.replace("/admin/"); }, [pathname]);
  // An editor invite opened while signed out: come back to it after signing in
  if (pathname.startsWith("/events/join/")) { try { sessionStorage.setItem("jovita-after-login", pathname); } catch { /* private window */ } }
  // A plan picked on getjovita.com: come back to its payment step after signing in (or signing up)
  if (pathname === "/settings" && /[?&]buy=(pro|studio)/.test(search)) { try { sessionStorage.setItem("jovita-after-login", pathname + search); } catch { /* private window */ } }
  return pathname === "/" ? <div className="loading">{tx("Loading…")}</div> : <Navigate to="/login" replace />;
}

// Lets getjovita.com know you're signed in, so it shows "Open Jovita" instead of "Sign in" (no account details in it)
function markSignedIn(on) {
  if (!/getjovita\.com$/.test(location.hostname)) return;
  document.cookie = on ? "jv_in=1; domain=.getjovita.com; path=/; max-age=2592000; secure; samesite=lax" : "jv_in=; domain=.getjovita.com; path=/; max-age=0; secure; samesite=lax";
}

export default function App() {
  // A studio's own address only shows their client pages
  // Event Drop guest pages work on the studio's own address too (the QR codes use it)
  if (onStudioHost() && !/^\/(e|m)\//.test(location.pathname)) return <StudioSite />;
  return <JovitaApp />;
}

function JovitaApp() {
  const nav = useNavigate();
  const [session, setSession] = useState(undefined);
  const [gate, setGate] = useState(undefined); // two-step code still needed (undefined while checking)
  useEffect(() => { if (session !== undefined) markSignedIn(!!session); }, [session]);
  useEffect(() => { if (session) { let on = true; needsCode().then((v) => on && setGate(v)); return () => { on = false; }; } setGate(undefined); }, [!!session, session?.access_token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      setSession(s);
      // Opened from a reset email (old emails link to the home page): go straight to choosing a new password
      if (e === "PASSWORD_RECOVERY" && window.location.pathname !== "/reset-password") nav("/reset-password", { replace: true });
    });
    return () => sub.subscription.unsubscribe();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
    <LeaveGuard />
    <Routes>
      <Route path="/p/:token" element={<Portal />} />
      <Route path="/g/:token" element={<ClientGallery />} />
      <Route path="/i/:token" element={<InvoiceView />} />
      <Route path="/cs/:token" element={<CallSheetPage />} />
      <Route path="/e/:token" element={<EventJoin />} />
      <Route path="/m/:token" element={<EventMine />} />
      {["/about", "/help", "/privacy", "/pricing"].map((p) => <Route key={p} path={p} element={<ToSite />} />)}
      <Route path="/spotlight" element={<SpotlightList />} />
      <Route path="/spotlight/:slug" element={<SpotlightPost />} />
      <Route path="/reset-password" element={<NewPassword session={session} />} />
      <Route path="/login" element={session ? <Navigate to="/" replace /> : <Auth initial="signin" />} />
      <Route path="/signup" element={session ? <Navigate to="/" replace /> : <Auth initial="signup" />} />
      <Route
        path="/*"
        element={
          session === undefined || (session && gate === undefined) ? <div className="loading">{tx("Loading…")}</div>
          : !session ? <SignedOut />
          : gate ? <TwoStepGate onDone={() => needsCode().then(setGate)} />
          : <DataProvider session={session}><Studio /></DataProvider>
        }
      />
    </Routes>
    </>
  );
}
