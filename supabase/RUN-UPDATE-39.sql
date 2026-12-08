-- Jovita update 39: the client page shows discounts and tax on quotes and invoices.
-- get_portal now sends each invoice's discount, discount type and tax rate (it didn't, so a discounted quote showed full price).
-- Paste into Supabase › SQL Editor › New query (project: jovita) and press Run. Safe to run more than once.
create or replace function public.get_portal(p_token uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'project', jsonb_build_object('id', p.id, 'title', p.title, 'type', p.type, 'stage', p.stage, 'session_date', p.session_date,
       'amount', p.amount, 'currency', p.currency, 'contract_signed', p.contract_signed, 'deposit_paid', p.deposit_paid,
       'gallery_delivered', p.gallery_delivered, 'release_signed', p.release_signed),
    'client', jsonb_build_object('name', c.name, 'email', c.email, 'phone', c.phone, 'city', c.city, 'address', c.address, 'company', c.company, 'people', (select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'company', x.company) order by x.name), '[]'::jsonb)
        from public.clients x where x.studio_id = p.studio_id and x.id <> c.id and x.id = any(p.people))),
    'studio', jsonb_build_object('name', s.name, 'logo_path', case when s.plan <> 'free' then s.logo_path end, 'branded', s.plan <> 'free', 'pay_paystack', s.pay_paystack, 'pay_flutterwave', s.pay_flutterwave, 'pay_stripe', s.pay_stripe, 'pay_paypal', s.pay_paypal, 'pay_transfer', s.pay_transfer, 'bank_details', s.bank_details),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('provider', a.provider, 'label', a.label, 'public_key', a.public_key, 'details', a.details) order by a.connected_at)
        from public.payment_accounts a where a.studio_id = p.studio_id and a.enabled), '[]'::jsonb),
    'contract', (select t.body from public.templates t where t.studio_id = p.studio_id and t.kind = 'contract'
                  and (t.id = p.contract_template_id or (p.contract_template_id is null and t.is_default)) order by (t.id = p.contract_template_id) desc limit 1),
    'release', (select t.body from public.templates t where t.studio_id = p.studio_id and t.kind = 'model_release'
                  and (t.id = p.release_template_id or (p.release_template_id is null and t.is_default)) order by (t.id = p.release_template_id) desc limit 1),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'label', i.label, 'amount', i.amount, 'currency', i.currency,
        'due_date', i.due_date, 'status', i.status, 'payment_reported_at', i.payment_reported_at, 'items', i.items, 'notes', i.notes, 'methods', i.methods,
        'kind', i.kind, 'accepted_at', i.accepted_at, 'review_at', i.review_at, 'amount_paid', i.amount_paid,
        'discount', i.discount, 'discount_type', i.discount_type, 'tax_rate', i.tax_rate) order by i.due_date)
        from public.invoices i where i.project_id = p.id and i.status in ('sent','paid')), '[]'::jsonb),
    'booking', (select jsonb_build_object('starts_at', b.starts_at, 'location', b.location) from public.bookings b where b.project_id = p.id order by b.starts_at limit 1),
    'gallery', (select jsonb_build_object('title', g.title, 'photo_count', g.photo_count, 'status', g.status, 'share_token', g.share_token) from public.galleries g where g.project_id = p.id and g.status = 'delivered' limit 1)
  )
  from public.projects p
  join public.clients c on c.id = p.client_id
  join public.studios s on s.id = p.studio_id
  where p.portal_token = p_token
$function$;
