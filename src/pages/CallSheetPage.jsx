// The crew's view-only call sheet: /cs/<call_sheet_token>. No account needed.
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../supabase";
import { tx } from "../lib/i18n";
import StudioLogo from "../components/StudioLogo";
import CallSheetView from "../components/CallSheetView";
import { LangSwitch } from "../components/Lang";
import { Mark } from "../components/Icon";

export default function CallSheetPage() {
  const { token } = useParams();
  const [d, setD] = useState(undefined);
  useEffect(() => {
    supabase.rpc("call_sheet_view", { p_token: token }).then(({ data, error }) => setD(error ? null : data || null));
  }, [token]);
  if (d === undefined) return <div className="cs-page"><p className="sub">{tx("Loading…")}</p></div>;
  if (!d) return <div className="cs-page"><h1 className="h-l">{tx("This call sheet isn't available")}</h1><p className="sub">{tx("Ask the photographer for a new link.")}</p></div>;
  const s = { ...d.studio, plan: d.studio.branded ? "pro" : "free" };
  return (
    <div className="cs-page">
      <header style={{ display: "flex", alignItems: "center", gap: 12 }}><StudioLogo studio={s} /><b style={{ flex: 1 }}>{d.studio.name}</b><LangSwitch compact /></header>
      <h1 className="h-xl" style={{ margin: 0 }}>{d.sheet.heading || d.project.title}</h1>
      <CallSheetView data={{ ...d, editable: false }} token={token} />
      {!d.studio.branded && <p className="sub" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>{tx("Powered by")}{" "}<Mark dot="currentColor" style={{ width: 10, height: 14 }} />{" "}{tx("jovita")}</p>}
    </div>
  );
}
