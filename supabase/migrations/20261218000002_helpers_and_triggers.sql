-- =====================================================================
-- SAHYADRI BAZAR — Migration 2: role helpers, triggers, shop timing
-- Internal helpers live in schema "private", which PostgREST does not
-- expose, so they cannot be called directly over the API.
-- =====================================================================

create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Role helpers (security definer so RLS policies can call them without
-- recursing into profiles' own RLS).
-- ---------------------------------------------------------------------
create or replace function private.my_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.is_active
$$;

create or replace function private.is_owner()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_role() = 'owner', false) $$;

-- owner or manager: can manage catalogue, prices, villages, settings
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_role() in ('owner', 'manager'), false) $$;

-- owner, manager or shop staff: can operate orders and stock
create or replace function private.is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_role() in ('owner', 'manager', 'staff'), false) $$;

create or replace function private.is_delivery()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(private.my_role() = 'delivery', false) $$;

-- true when the delivery boy calling has an active assignment for the order
create or replace function private.is_assigned_to(p_order_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.delivery_assignments a
    where a.order_id = p_order_id and a.delivery_boy_id = auth.uid() and a.is_active
  ) and private.is_delivery()
$$;

-- true when the order belongs to the calling customer
create or replace function private.owns_order(p_order_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.orders o where o.id = p_order_id and o.customer_id = auth.uid())
$$;

grant execute on all functions in schema private to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','customers','staff','delivery_boys','villages','addresses','categories',
    'products','product_variants','inventory','carts','cart_items','coupons','orders',
    'payments','shop_settings','shop_timings'
  ] loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function private.set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- New auth user  ->  profile + customer + cart
-- ---------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := case when coalesce(new.phone, '') <> '' then '+' || ltrim(new.phone, '+') end;
begin
  insert into public.profiles (id, role, full_name, phone, email, avatar_path)
  values (
    new.id,
    'customer',
    nullif(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), ''),
    v_phone,
    nullif(new.email, ''),
    null
  )
  on conflict (id) do nothing;

  insert into public.customers (id, whatsapp_number) values (new.id, v_phone)
  on conflict (id) do nothing;

  insert into public.carts (customer_id) values (new.id)
  on conflict (customer_id) do nothing;

  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Keep phone/email in sync when the user changes them through Supabase Auth
create or replace function private.handle_user_contact_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles
     set phone = case when coalesce(new.phone, '') <> '' then '+' || ltrim(new.phone, '+') else phone end,
         email = coalesce(nullif(new.email, ''), email)
   where id = new.id;
  return new;
end $$;

create trigger on_auth_user_contact_changed
  after update of phone, email on auth.users
  for each row
  when (old.phone is distinct from new.phone or old.email is distinct from new.email)
  execute function private.handle_user_contact_change();

-- Users may edit their own profile but never their role or active flag.
create or replace function private.protect_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  -- auth.uid() is null for service_role / SQL editor: allowed
  if auth.uid() is null then return new; end if;
  if (new.role is distinct from old.role or new.is_active is distinct from old.is_active) then
    if not private.is_owner() then
      raise exception 'Only the owner can change roles or account status' using errcode = '42501';
    end if;
    if new.id = auth.uid() then
      raise exception 'You cannot change your own role or status' using errcode = '42501';
    end if;
  end if;
  if new.phone is distinct from old.phone or new.email is distinct from old.email then
    raise exception 'Phone and email are changed through login settings' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger protect_profile before update on public.profiles
  for each row execute function private.protect_profile();

-- ---------------------------------------------------------------------
-- Inventory: auto-create row for each variant, mirror availability,
-- price history, low-stock alerts
-- ---------------------------------------------------------------------
create or replace function private.create_inventory_row()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.inventory (variant_id) values (new.id) on conflict do nothing;
  insert into public.price_history (variant_id, mrp, selling_price, changed_by)
  values (new.id, new.mrp, new.selling_price, auth.uid());
  return new;
end $$;

create trigger create_inventory_row after insert on public.product_variants
  for each row execute function private.create_inventory_row();

create or replace function private.variant_price_history()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.mrp is distinct from old.mrp or new.selling_price is distinct from old.selling_price then
    insert into public.price_history (variant_id, mrp, selling_price, changed_by)
    values (new.id, new.mrp, new.selling_price, auth.uid());
  end if;
  return new;
end $$;

create trigger variant_price_history after update of mrp, selling_price on public.product_variants
  for each row execute function private.variant_price_history();

-- Customers can't read inventory, so the sellable quantity is mirrored
-- onto product_variants.available_qty.
create or replace function private.sync_inventory()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_new_avail int := new.quantity_on_hand - new.quantity_reserved;
  v_old_avail int := case when tg_op = 'UPDATE' then old.quantity_on_hand - old.quantity_reserved end;
  v_name text;
begin
  update public.product_variants set available_qty = v_new_avail
   where id = new.variant_id and available_qty is distinct from v_new_avail;

  if tg_op = 'UPDATE' and new.purchase_price is distinct from old.purchase_price then
    insert into public.price_history (variant_id, purchase_price, changed_by)
    values (new.variant_id, new.purchase_price, auth.uid());
  end if;

  -- Alert owners/managers when stock crosses a threshold downward
  if tg_op = 'UPDATE' and v_new_avail < v_old_avail
     and (v_new_avail = 0 or (v_new_avail <= new.low_stock_threshold and v_old_avail > new.low_stock_threshold)) then
    select p.name_en || ' — ' || trim(to_char(v.unit_size, 'FM999990.###')) || ' ' || v.unit
      into v_name
      from public.product_variants v join public.products p on p.id = v.product_id
     where v.id = new.variant_id;

    insert into public.notifications (profile_id, channel, template_name, title, body, payload)
    select pr.id, 'in_app',
           case when v_new_avail = 0 then 'out_of_stock' else 'low_stock' end,
           case when v_new_avail = 0 then 'Out of stock' else 'Low stock' end,
           v_name || ': ' || v_new_avail || ' left',
           jsonb_build_object('variant_id', new.variant_id, 'available', v_new_avail)
      from public.profiles pr
     where pr.role in ('owner', 'manager') and pr.is_active;
  end if;
  return new;
end $$;

create trigger sync_inventory after insert or update on public.inventory
  for each row execute function private.sync_inventory();

-- ---------------------------------------------------------------------
-- Shop open / closed
-- ---------------------------------------------------------------------
create or replace function public.is_shop_open(p_at timestamptz default now())
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  s  public.shop_settings;
  h  public.holidays;
  tm public.shop_timings;
  local_ts timestamp;
  d date;
  t time;
begin
  select * into s from public.shop_settings where id = 1;
  if not found then return false; end if;
  if s.is_emergency_closed then return false; end if;
  if s.is_temporarily_closed and (s.temporary_closure_until is null or p_at < s.temporary_closure_until) then
    return false;
  end if;

  local_ts := p_at at time zone s.timezone;
  d := local_ts::date;
  t := local_ts::time;

  select * into h from public.holidays where holiday_date = d;
  if found then
    if h.is_closed then return false; end if;
    return t >= h.opens_at and t < h.closes_at;
  end if;

  select * into tm from public.shop_timings where day_of_week = extract(dow from d)::smallint;
  if not found or not tm.is_open then return false; end if;
  if t < tm.opens_at or t >= tm.closes_at then return false; end if;
  if tm.break_start is not null and t >= tm.break_start and t < tm.break_end then return false; end if;
  return true;
end $$;

-- Everything a client needs to render the open/closed banner.
create or replace function public.get_shop_status()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  s public.shop_settings;
  v_open boolean := public.is_shop_open(now());
  v_today date;
  tm public.shop_timings;
  h public.holidays;
begin
  select * into s from public.shop_settings where id = 1;
  v_today := (now() at time zone coalesce(s.timezone, 'Asia/Kolkata'))::date;
  select * into h from public.holidays where holiday_date = v_today;
  select * into tm from public.shop_timings where day_of_week = extract(dow from v_today)::smallint;

  return jsonb_build_object(
    'is_open', v_open,
    'shop_name', s.shop_name,
    'reason', case
                when s.is_emergency_closed then 'emergency'
                when s.is_temporarily_closed and (s.temporary_closure_until is null or now() < s.temporary_closure_until) then 'temporary'
                when h.id is not null and h.is_closed then 'holiday'
                when tm.day_of_week is null or not tm.is_open then 'weekly_holiday'
                when not v_open then 'outside_hours'
              end,
    'holiday_name', h.name,
    'closure_message', s.closure_message,
    'temporary_closure_until', s.temporary_closure_until,
    'message', jsonb_build_object('en', s.closed_message_en, 'mr', s.closed_message_mr, 'hi', s.closed_message_hi),
    'today', jsonb_build_object(
      'opens_at', coalesce(h.opens_at, tm.opens_at),
      'closes_at', coalesce(h.closes_at, tm.closes_at),
      'break_start', tm.break_start,
      'break_end', tm.break_end),
    'allow_scheduled_orders', s.allow_scheduled_orders,
    'max_schedule_days_ahead', s.max_schedule_days_ahead,
    'min_order_amount', s.min_order_amount,
    'support_phone', s.support_phone,
    'support_whatsapp', s.support_whatsapp
  );
end $$;

-- ---------------------------------------------------------------------
-- Audit log (generic row trigger)
-- ---------------------------------------------------------------------
create or replace function private.audit_row()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_id  text  := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'variant_id', v_old ->> 'variant_id',
                          v_new ->> 'day_of_week', v_old ->> 'day_of_week');
begin
  if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then
    return new;  -- nothing meaningful changed
  end if;
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, old_data, new_data)
  values (auth.uid(), private.my_role(), tg_op, tg_table_name, v_id, v_old, v_new);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','staff','delivery_boys','villages','delivery_charges','categories','products',
    'product_variants','product_images','inventory','coupons','orders','payments','invoices',
    'delivery_assignments','shop_settings','shop_timings','holidays'
  ] loop
    execute format(
      'create trigger audit_row after insert or update or delete on public.%I
         for each row execute function private.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Order status -> notifications outbox (WhatsApp + push + in-app)
-- ---------------------------------------------------------------------
create or replace function private.enqueue_order_notifications()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  c         public.customers;
  p         public.profiles;
  v_to      text;
  v_payload jsonb;
  v_templates text[];
  t text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  v_templates := case new.status
    when 'placed'           then array['order_placed', 'payment_successful']
    when 'accepted'         then array['order_accepted']
    when 'packed'           then array['order_packed']
    when 'out_for_delivery' then array['order_dispatched']
    when 'delivered'        then array['order_delivered']
    when 'rejected'         then array['order_rejected']
    when 'cancelled'        then array['order_cancelled']
    else array[]::text[]
  end;
  if cardinality(v_templates) = 0 then return new; end if;

  select * into c from public.customers where id = new.customer_id;
  select * into p from public.profiles where id = new.customer_id;
  v_to := coalesce(c.whatsapp_number, p.phone);
  v_payload := jsonb_build_object(
    'to', v_to,
    'lang', p.preferred_lang,
    'customer_name', coalesce(p.full_name, 'Customer'),
    'order_number', new.order_number,
    'amount', new.total_amount,
    'status', new.status,
    'reason', coalesce(new.rejection_reason, new.cancellation_reason)
  );

  foreach t in array v_templates loop
    -- in-app (always)
    insert into public.notifications (profile_id, order_id, channel, template_name, payload)
    values (new.customer_id, new.id, 'in_app', t, v_payload)
    on conflict do nothing;
    -- push (edge function skips if the user has no tokens)
    insert into public.notifications (profile_id, order_id, channel, template_name, payload)
    values (new.customer_id, new.id, 'push', t, v_payload)
    on conflict do nothing;
    -- WhatsApp, only with opt-in and a number
    if c.whatsapp_opt_in and v_to is not null then
      insert into public.notifications (profile_id, order_id, channel, template_name, payload)
      values (new.customer_id, new.id, 'whatsapp', t, v_payload)
      on conflict do nothing;
    end if;
  end loop;

  -- Tell the shop about every newly paid order
  if new.status = 'placed' then
    insert into public.notifications (profile_id, order_id, channel, template_name, title, body, payload)
    select pr.id, null, ch, 'new_order', 'New order ' || new.order_number,
           '₹' || new.total_amount || ' — ' || coalesce(p.full_name, 'Customer'),
           jsonb_build_object('order_id', new.id, 'order_number', new.order_number)
      from public.profiles pr
      cross join unnest(array['in_app', 'push']::public.notification_channel[]) ch
     where pr.role in ('owner', 'manager', 'staff') and pr.is_active;
  end if;

  return new;
end $$;

create trigger enqueue_order_notifications after insert or update of status on public.orders
  for each row execute function private.enqueue_order_notifications();

-- Invoice issued -> send the PDF on WhatsApp (edge function renders the PDF first)
create or replace function private.enqueue_invoice_notification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  o public.orders;
  c public.customers;
  p public.profiles;
begin
  select * into o from public.orders where id = new.order_id;
  select * into c from public.customers where id = o.customer_id;
  select * into p from public.profiles where id = o.customer_id;
  if c.whatsapp_opt_in and coalesce(c.whatsapp_number, p.phone) is not null then
    insert into public.notifications (profile_id, order_id, channel, template_name, payload, send_after)
    values (o.customer_id, o.id, 'whatsapp', 'invoice_pdf',
            jsonb_build_object('to', coalesce(c.whatsapp_number, p.phone), 'lang', p.preferred_lang,
                               'invoice_id', new.id, 'invoice_number', new.invoice_number,
                               'order_number', o.order_number, 'amount', new.amount),
            now() + interval '30 seconds')
    on conflict do nothing;
  end if;
  return new;
end $$;

create trigger enqueue_invoice_notification after insert on public.invoices
  for each row execute function private.enqueue_invoice_notification();
