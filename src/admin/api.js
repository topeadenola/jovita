import { supabase } from "../supabase";
import { sampleAiUsage, sampleNotifications, sampleOverview, sampleStudios } from "./sample";

// Every call takes `sample`: true shows preview data and never touches the database.
const must = ({ data, error }) => { if (error) throw error; return data; };

export const api = {
  async isAdmin() { const { data, error } = await supabase.rpc("is_admin"); if (error) throw error; return !!data; },
  // Ask Jovita usage. Counts only: HQ never sees what anyone asked.
  async aiUsage(days, sample) { return sample ? sampleAiUsage(days) : must(await supabase.rpc("admin_ai_usage", { p_days: days })); },
  async overview(days, sample) { return sample ? sampleOverview(days) : must(await supabase.rpc("admin_overview", { p_days: days })); },
  async studios({ search = "", plan = "", limit = 50, offset = 0 }, sample) {
    if (sample) {
      const q = search.toLowerCase();
      const all = sampleStudios().filter((s) => (!plan || s.plan === plan) && (!q || s.name.toLowerCase().includes(q) || s.email.includes(q)));
      return { total: all.length, rows: all.slice(offset, offset + limit) };
    }
    return must(await supabase.rpc("admin_studios", { p_search: search, p_plan: plan, p_limit: limit, p_offset: offset }));
  },
  async allStudios(sample) { if (sample) return sampleStudios(); return (must(await supabase.rpc("admin_studios", { p_search: "", p_plan: "", p_limit: 100000, p_offset: 0 }))).rows; },
  async studioEvents(id, sample) {
    if (sample) return [{ kind: "upgrade", at: new Date(Date.now() - 3 * 864e5).toISOString(), meta: { from: "free", to: "pro" } }, { kind: "invoice_paid", at: new Date(Date.now() - 6 * 864e5).toISOString(), meta: { amount: 450000, currency: "NGN" } }, { kind: "gallery_published", at: new Date(Date.now() - 9 * 864e5).toISOString(), meta: {} }, { kind: "onboarded", at: new Date(Date.now() - 40 * 864e5).toISOString(), meta: {} }, { kind: "signup", at: new Date(Date.now() - 40 * 864e5).toISOString(), meta: {} }];
    return must(await supabase.rpc("admin_studio_events", { p_studio: id }));
  },
  async gifts(sample) { return sample ? [] : must(await supabase.rpc("admin_gifts")); },
  async giftPlan(emails, plan, until, note) { return must(await supabase.rpc("admin_gift_plan", { p_emails: emails, p_plan: plan, p_until: until, p_note: note })); },
  async cancelGift(id) { must(await supabase.rpc("admin_cancel_gift", { p_gift: id })); },
  async expireGifts() { try { await supabase.rpc("admin_expire_gifts"); } catch { /* before update 10 */ } },
  async periods(id, sample) { if (sample) return []; return must(await supabase.from("subscription_periods").select("*").eq("studio_id", id).order("ends_at", { ascending: false })); },
  async addPeriod(id, plan, months, amount = 0, currency = "NGN") { return must(await supabase.rpc("admin_add_period", { p_studio: id, p_plan: plan, p_months: months, p_amount: amount, p_currency: currency })); },
  async removePeriod(pid) { must(await supabase.rpc("admin_remove_period", { p_period: pid })); },
  async updateStudio(id, patch, sample) { if (sample) return; must(await supabase.rpc("admin_update_studio", { p_studio: id, p_patch: patch })); },
  async notifications(sample) { return sample ? sampleNotifications() : must(await supabase.from("admin_notifications").select("*").order("created_at", { ascending: false }).limit(60)); },
  async markRead(ids, sample) { if (sample || !ids.length) return; must(await supabase.from("admin_notifications").update({ read: true }).in("id", ids)); },
  async milestones(sample) {
    if (sample) return [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000].map((g) => ({ metric: "studios", goal: g, reached_at: g <= 1000 ? new Date(Date.now() - (1000 / g) * 864e5 * 4).toISOString() : null, celebrated: g < 1000 }))
      .concat([10, 50, 100, 250, 500, 1000].map((g) => ({ metric: "paying", goal: g, reached_at: g <= 250 ? new Date(Date.now() - (250 / g) * 864e5 * 6).toISOString() : null, celebrated: true })));
    return must(await supabase.from("milestones").select("*").order("goal"));
  },
  async celebrated(m, sample) { if (sample) return; must(await supabase.from("milestones").update({ celebrated: true }).eq("metric", m.metric).eq("goal", m.goal)); },
  async prices() { const { data } = await supabase.from("plan_prices").select("*"); return data || []; },
  async offers(sample) { if (sample) return []; const { data, error } = await supabase.from("plan_offers").select("*").order("created_at", { ascending: false }); if (error) throw error; return data || []; },
  async addOffer(row) { return must(await supabase.from("plan_offers").insert(row).select().single()); },
  async updateOffer(id, patch) { must(await supabase.from("plan_offers").update(patch).eq("id", id)); },
  async savePrice(row) { must(await supabase.from("plan_prices").upsert(row)); },
  async billing(sample) { if (sample) return []; return must(await supabase.from("billing_payments").select("*, studios(name)").order("paid_at", { ascending: false }).limit(200)); },
  async events(kind, sample) {
    if (sample) return sampleOverview(30).recent.concat(sampleOverview(90).recent).map((e) => ({ ...e, created_at: e.at, studios: { name: e.studio } }));
    let q = supabase.from("events").select("*, studios(name)").order("created_at", { ascending: false }).limit(300);
    if (kind) q = q.eq("kind", kind);
    const rows = must(await q);
    // Studios' own privacy rules hide other studios' names from a plain join, so fill them in from the HQ studio list
    if (rows.some((e) => !e.studios?.name && e.studio_id)) {
      try {
        const names = new Map((await this.allStudios(false)).map((x) => [x.id, x.name]));
        rows.forEach((e) => { if (!e.studios?.name && names.get(e.studio_id)) e.studios = { ...(e.studios || {}), name: names.get(e.studio_id) }; });
      } catch { /* keep "A studio" */ }
    }
    return rows;
  },
  async newsletters() { return must(await supabase.rpc("admin_newsletters")); },
  async newsletterAudiences() { return must(await supabase.rpc("admin_newsletter_audiences")); },
  async newsletterPeople(id) { return must(await supabase.from("newsletter_people").select("id, email, first_name, status, sent_at, opened_at, opens, clicked_at, clicks, last_link, unsubscribed_at").eq("newsletter_id", id).order("clicked_at", { ascending: false, nullsFirst: false }).order("opened_at", { ascending: false, nullsFirst: false }).order("email").limit(1000)); },
  // action: test (to you only), send, more
  async newsletter(body) {
    const { data, error } = await supabase.functions.invoke("newsletter", { body });
    if (error) { let m = ""; try { m = (await error.context.json()).error; } catch { /* no details */ } throw new Error(m || "Couldn't reach the email service. Please try again."); }
    return data;
  },
  // Saved and scheduled emails (update 57). Null until it has run.
  async emailDrafts() { const { data, error } = await supabase.rpc("admin_email_drafts"); return error ? null : data; },
  async emailSave(id, letter) { return must(await supabase.rpc("admin_email_save", { p_id: id || null, p: letter })); },
  async emailDelete(id) { must(await supabase.rpc("admin_email_delete", { p_id: id })); },
  async emailSchedule(id, at) { must(await supabase.rpc("admin_email_schedule", { p_id: id, p_at: at })); },
  async emailUnschedule(id) { must(await supabase.rpc("admin_email_unschedule", { p_id: id })); },
  async whatsapp() { return must(await supabase.rpc("admin_whatsapp")); },
  async waPeople(id) { return must(await supabase.from("wa_messages").select("id, phone, name, status, error, sent_at, delivered_at, read_at").eq("broadcast_id", id).order("read_at", { ascending: false, nullsFirst: false }).order("delivered_at", { ascending: false, nullsFirst: false }).order("name").limit(1000)); },
  async waList(list) { return must(await supabase.from("wa_people").select("phone, name").eq("list", list).order("name").limit(1000)); },
  async waOptouts() { return must(await supabase.from("wa_optouts").select("phone").limit(1000)).map((x) => x.phone); },
  async waThread(phone) { const rows = must(await supabase.from("wa_messages").select("id, incoming, body, status, created_at, template, wa_broadcasts(wa_templates(name))").eq("phone", phone).not("status", "in", "(waiting,skipped)").order("created_at", { ascending: false }).limit(60)).reverse(); supabase.rpc("admin_wa_seen", { p_phone: phone }).then(() => {}); return rows; },
  async waAddPeople(list, people) { return must(await supabase.rpc("admin_wa_add_people", { p_list: list, p_people: people })); },
  async waOptOut(phone) { must(await supabase.rpc("admin_wa_opt_out", { p_phone: phone })); },
  // Drafts and scheduled broadcasts (update 56)
  async waSave(id, message) { return must(await supabase.rpc("admin_wa_save", { p_id: id || null, p_message: message })); },
  async waDeleteDraft(id) { must(await supabase.rpc("admin_wa_delete_draft", { p_id: id })); },
  async waSchedule(id, template, list, n, at) { return must(await supabase.rpc("admin_wa_schedule", { p_id: id || null, p_template: template, p_list: list, p_count: n, p_at: at })); },
  async waUnschedule(id) { must(await supabase.rpc("admin_wa_unschedule", { p_id: id })); },
  async waPicture(file) {
    const path = `whatsapp/${crypto.randomUUID()}.${file.type === "image/png" ? "png" : "jpg"}`;
    must(await supabase.storage.from("spotlight").upload(path, file, { contentType: file.type }));
    return supabase.storage.from("spotlight").getPublicUrl(path).data.publicUrl;
  },
  // action: sync, connect, approve, test, send, more, reply
  async wa(body) {
    const { data, error } = await supabase.functions.invoke("whatsapp", { body });
    if (error) { let m = ""; try { m = (await error.context.json()).error; } catch { /* no details */ } throw new Error(m || "Couldn't reach WhatsApp. Please try again."); }
    return data;
  },
  // Anonymous reader counts for Spotlight, by post id (update 55)
  async spotlightReads(days) { return must(await supabase.rpc("admin_spotlight_reads", { p_days: days })); },
  async announcements() { return must(await supabase.from("announcements").select("*").order("created_at", { ascending: false })); },
  async saveAnnouncement(row) { return must(row.id ? await supabase.from("announcements").update(row).eq("id", row.id).select().single() : await supabase.from("announcements").insert(row).select().single()); },
  async deleteAnnouncement(id) { must(await supabase.from("announcements").delete().eq("id", id)); },
  async admins() { return must(await supabase.from("admins").select("*")); },
  async audit() { return must(await supabase.from("admin_audit").select("*").order("created_at", { ascending: false }).limit(100)); },
  listen(onNote) {
    const ch = supabase.channel("hq-notes").on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_notifications" }, (p) => onNote(p.new)).subscribe();
    return () => supabase.removeChannel(ch);
  },
};
