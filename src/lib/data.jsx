import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import { setLinkStudio } from "./links";

const DataCtx = createContext(null);
export const useData = () => useContext(DataCtx);

const TABLES = ["clients", "projects", "invoices", "session_types", "bookings", "galleries", "messages", "templates", "expenses", "subscriptions", "calendar_connections", "calendar_busy", "shoot_checklists"];

export function DataProvider({ session, children }) {
  const [state, setState] = useState({ loading: true, error: null, studio: null });

  const syncing = useRef(false);
  const load = useCallback(async () => {
    const { data: studio, error } = await supabase.from("studios").select("*").maybeSingle();
    if (error || !studio) {
      setState((s) => ({ ...s, loading: false, error: error ? error.message : "We couldn't find your studio. Try signing out and in again." }));
      return;
    }
    const results = await Promise.all(TABLES.map((t) => supabase.from(t).select("*").order("created_at", { ascending: false })));
    const next = { loading: false, error: null, studio };
    setLinkStudio(studio);
    TABLES.forEach((t, i) => { next[t] = results[i].data || []; });
    setState(next);
    // Pull fresh Google Calendar changes at most every 5 minutes (the server also syncs every 15 minutes on its own).
    // A connection Google has ended isn't retried here: the Connections card asks the owner to reconnect.
    const conn = next.calendar_connections?.[0];
    if (conn && !/Reconnect Google Calendar/i.test(conn.last_error || "") && (!conn.last_synced_at || Date.now() - new Date(conn.last_synced_at) > 5 * 6e4) && !syncing.current) {
      syncing.current = true;
      supabase.functions.invoke("google-calendar", { body: { action: "sync" }, region: "eu-west-2" })
        .then(({ data: r, error: e }) => { if (!e && r && (r.pushed || r.pulled)) load(); })
        .finally(() => { syncing.current = false; });
    }
  }, []);

  useEffect(() => { load(); }, [load, session?.user?.id]);

  // Small helpers so pages can write without repeating studio_id
  // When bookings change, push them to Google Calendar if it's connected
  const pushCal = async (table) => {
    if (table !== "bookings" || !state.calendar_connections?.length) return;
    await supabase.functions.invoke("google-calendar", { body: { action: "sync" }, region: "eu-west-2" }).catch(() => {});
    await load();
  };
  const insert = async (table, row) => {
    const { data, error } = await supabase.from(table).insert({ ...row, studio_id: state.studio.id }).select().single();
    if (error) throw error;
    await load();
    pushCal(table);
    return data;
  };
  const update = async (table, id, patch) => {
    const { data, error } = await supabase.from(table).update(patch).eq("id", id).select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("That change didn't save. Refresh the page and try again.");
    await load();
    pushCal(table);
  };
  const remove = async (table, id) => {
    const gid = table === "bookings" && (state.bookings || []).find((b) => b.id === id)?.google_event_id;
    if (gid) await supabase.functions.invoke("google-calendar", { body: { action: "delete_event", google_event_id: gid }, region: "eu-west-2" }).catch(() => {});
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) throw error;
    await load();
  };
  const updateStudio = async (patch) => {
    const { error } = await supabase.from("studios").update(patch).eq("id", state.studio.id);
    if (error) throw error;
    await load();
  };

  const client = (id) => (state.clients || []).find((c) => c.id === id) || { name: "Unknown client", city: "" };
  // People who emailed you but aren't clients yet live only in the Inbox until you add them
  const all = state.clients || [];
  const clients = all.filter((c) => c.status !== "inbox");
  const senders = all.filter((c) => c.status === "inbox");
  const project = (id) => (state.projects || []).find((p) => p.id === id);

  return (
    <DataCtx.Provider value={{ ...state, clients, senders, reload: load, insert, update, remove, updateStudio, client, project, session }}>
      {children}
    </DataCtx.Provider>
  );
}
