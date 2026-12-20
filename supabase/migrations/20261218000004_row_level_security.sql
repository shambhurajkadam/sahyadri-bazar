-- =====================================================================
-- SAHYADRI BAZAR — Migration 4: Row Level Security
--   anon       : browse catalogue, villages, shop timings
--   customer   : own profile, addresses, cart, wishlist, orders, support
--   delivery   : own profile + orders actively assigned to them
--   staff      : operate orders & stock, read customers
--   manager    : + catalogue, prices, villages, coupons, settings, reports
--   owner      : everything + roles + audit log
-- Writes to orders, payments, stock and invoices happen only inside the
-- security-definer functions from migration 3 (clients cannot insert).
-- =====================================================================

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Extra guards for columns RLS can't protect -------------------------

-- Customers may edit WhatsApp settings / default address, not their stats.
create or replace function private.protect_customer_stats()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.total_orders := old.total_orders;
    new.total_spent  := old.total_spent;
  end if;
  return new;
end $$;
create trigger protect_customer_stats before update on public.customers
  for each row execute function private.protect_customer_stats();

-- Stock quantities only change through adjust_stock / checkout functions.
create or replace function private.protect_inventory_qty()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.quantity_on_hand is distinct from old.quantity_on_hand
          or new.quantity_reserved is distinct from old.quantity_reserved) then
    raise exception 'Use adjust_stock() to change stock quantities' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger protect_inventory_qty before update on public.inventory
  for each row execute function private.protect_inventory_qty();

-- available_qty is a mirror maintained by trigger
create or replace function private.protect_variant_qty()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then new.available_qty := 0;
    else new.available_qty := old.available_qty; end if;
  end if;
  return new;
end $$;
create trigger protect_variant_qty before insert or update on public.product_variants
  for each row execute function private.protect_variant_qty();

-- Delivery boys may only flip their own availability
create or replace function private.protect_delivery_boy()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and not private.is_admin() then
    new.vehicle_number := old.vehicle_number;
    new.created_by := old.created_by;
  end if;
  return new;
end $$;
create trigger protect_delivery_boy before update on public.delivery_boys
  for each row execute function private.protect_delivery_boy();

-- Notifications: recipients may only mark as read
create or replace function private.protect_notification()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new := old;  -- discard everything …
    new.read_at := coalesce(old.read_at, now());  -- … except marking read
  end if;
  return new;
end $$;
create trigger protect_notification before update on public.notifications
  for each row execute function private.protect_notification();

-- Support: only read_at may be updated by API users
create or replace function private.protect_support_message()
returns trigger language plpgsql set search_path = ''
as $$
declare v_read timestamptz := new.read_at;
begin
  if current_user in ('authenticated', 'anon') then
    new := old;
    new.read_at := v_read;
  end if;
  return new;
end $$;
create trigger protect_support_message before update on public.support_messages
  for each row execute function private.protect_support_message();

-- ---------------------------------------------------------------------
-- profiles / customers / staff / delivery_boys
-- ---------------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_staff()));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy profiles_update_owner on public.profiles for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

create policy customers_select on public.customers for select to authenticated
  using (id = (select auth.uid()) or (select private.is_staff()));
create policy customers_update_self on public.customers for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy staff_select on public.staff for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy staff_owner_write on public.staff for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

create policy delivery_boys_select on public.delivery_boys for select to authenticated
  using (id = (select auth.uid()) or (select private.is_staff()));
create policy delivery_boys_update_self on public.delivery_boys for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy delivery_boys_admin_write on public.delivery_boys for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------------
-- villages / delivery charges / addresses
-- ---------------------------------------------------------------------
create policy villages_public_read on public.villages for select to anon, authenticated
  using ((is_active and deleted_at is null) or (select private.is_staff()));
create policy villages_admin_write on public.villages for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy delivery_charges_public_read on public.delivery_charges for select to anon, authenticated
  using (
    (effective_to is null and exists (select 1 from public.villages v
                                       where v.id = village_id and v.is_active and v.deleted_at is null))
    or (select private.is_staff()));
create policy delivery_charges_admin_write on public.delivery_charges for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy addresses_own on public.addresses for all to authenticated
  using (customer_id = (select auth.uid()))
  with check (customer_id = (select auth.uid()));
create policy addresses_staff_read on public.addresses for select to authenticated
  using ((select private.is_staff()));

-- ---------------------------------------------------------------------
-- catalogue
-- ---------------------------------------------------------------------
create policy categories_public_read on public.categories for select to anon, authenticated
  using (is_active or (select private.is_staff()));
create policy categories_admin_write on public.categories for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy products_public_read on public.products for select to anon, authenticated
  using ((is_active and deleted_at is null) or (select private.is_staff()));
create policy products_admin_write on public.products for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy product_variants_public_read on public.product_variants for select to anon, authenticated
  using (
    (is_active and exists (select 1 from public.products p
                            where p.id = product_id and p.is_active and p.deleted_at is null))
    or (select private.is_staff()));
create policy product_variants_admin_write on public.product_variants for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy product_images_public_read on public.product_images for select to anon, authenticated
  using (true);
create policy product_images_admin_write on public.product_images for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy inventory_staff_read on public.inventory for select to authenticated
  using ((select private.is_staff()));
create policy inventory_admin_update on public.inventory for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy inventory_movements_staff_read on public.inventory_movements for select to authenticated
  using ((select private.is_staff()));

create policy price_history_admin_read on public.price_history for select to authenticated
  using ((select private.is_admin()));

-- ---------------------------------------------------------------------
-- cart / wishlist / recently viewed
-- ---------------------------------------------------------------------
create policy carts_own on public.carts for all to authenticated
  using (customer_id = (select auth.uid())) with check (customer_id = (select auth.uid()));

create policy cart_items_own on public.cart_items for all to authenticated
  using (exists (select 1 from public.carts c where c.id = cart_id and c.customer_id = (select auth.uid())))
  with check (exists (select 1 from public.carts c where c.id = cart_id and c.customer_id = (select auth.uid())));

create policy wishlists_own on public.wishlists for all to authenticated
  using (customer_id = (select auth.uid())) with check (customer_id = (select auth.uid()));

create policy recently_viewed_own on public.recently_viewed for all to authenticated
  using (customer_id = (select auth.uid())) with check (customer_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- coupons
-- ---------------------------------------------------------------------
create policy coupons_staff_read on public.coupons for select to authenticated
  using ((select private.is_staff()));
create policy coupons_admin_write on public.coupons for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy coupon_redemptions_read on public.coupon_redemptions for select to authenticated
  using (customer_id = (select auth.uid()) or (select private.is_staff()));

-- ---------------------------------------------------------------------
-- orders and everything hanging off them (read-only for API users)
-- ---------------------------------------------------------------------
create policy orders_read on public.orders for select to authenticated
  using (customer_id = (select auth.uid())
         or (select private.is_staff())
         or private.is_assigned_to(id));

create policy order_items_read on public.order_items for select to authenticated
  using ((select private.is_staff()) or private.owns_order(order_id) or private.is_assigned_to(order_id));

create policy order_item_costs_admin_read on public.order_item_costs for select to authenticated
  using ((select private.is_admin()));

create policy delivery_status_history_read on public.delivery_status_history for select to authenticated
  using ((select private.is_staff()) or private.owns_order(order_id) or private.is_assigned_to(order_id));

create policy delivery_assignments_read on public.delivery_assignments for select to authenticated
  using ((select private.is_staff()) or delivery_boy_id = (select auth.uid()));

create policy payments_read on public.payments for select to authenticated
  using ((select private.is_staff()) or private.owns_order(order_id));

create policy payment_transactions_admin_read on public.payment_transactions for select to authenticated
  using ((select private.is_admin()));

create policy invoices_read on public.invoices for select to authenticated
  using ((select private.is_staff()) or private.owns_order(order_id));

-- invoice_counters: no policies => server only

-- ---------------------------------------------------------------------
-- shop timing
-- ---------------------------------------------------------------------
create policy shop_settings_public_read on public.shop_settings for select to anon, authenticated using (true);
create policy shop_settings_admin_update on public.shop_settings for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy shop_timings_public_read on public.shop_timings for select to anon, authenticated using (true);
create policy shop_timings_admin_write on public.shop_timings for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy holidays_public_read on public.holidays for select to anon, authenticated using (true);
create policy holidays_admin_write on public.holidays for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------------
-- notifications / push tokens / support / audit
-- ---------------------------------------------------------------------
create policy notifications_read on public.notifications for select to authenticated
  using ((profile_id = (select auth.uid()) and channel = 'in_app') or (select private.is_admin()));
create policy notifications_mark_read on public.notifications for update to authenticated
  using (profile_id = (select auth.uid()) and channel = 'in_app')
  with check (profile_id = (select auth.uid()));

create policy push_tokens_own on public.push_tokens for all to authenticated
  using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));

create policy support_read on public.support_messages for select to authenticated
  using (customer_id = (select auth.uid()) or (select private.is_staff()));
create policy support_customer_insert on public.support_messages for insert to authenticated
  with check (customer_id = (select auth.uid()) and sender_id = (select auth.uid()) and not is_from_staff
              and (order_id is null or private.owns_order(order_id)));
create policy support_staff_insert on public.support_messages for insert to authenticated
  with check ((select private.is_staff()) and sender_id = (select auth.uid()) and is_from_staff);
create policy support_mark_read on public.support_messages for update to authenticated
  using (customer_id = (select auth.uid()) or (select private.is_staff()))
  with check (customer_id = (select auth.uid()) or (select private.is_staff()));

create policy audit_logs_owner_read on public.audit_logs for select to authenticated
  using ((select private.is_owner()));

-- ---------------------------------------------------------------------
-- Table privileges: API roles never write the server-managed tables,
-- even if a policy were added by mistake later.
-- ---------------------------------------------------------------------
revoke insert, update, delete on
  public.orders, public.order_items, public.order_item_costs, public.payments, public.payment_transactions,
  public.invoices, public.invoice_counters, public.inventory_movements, public.price_history,
  public.delivery_assignments, public.delivery_status_history, public.coupon_redemptions, public.audit_logs
  from anon, authenticated;
revoke insert, delete on public.inventory, public.profiles, public.customers from anon, authenticated;
revoke all on public.invoice_counters from anon, authenticated;
revoke usage, select on sequence public.order_number_seq from anon, authenticated;
