-- =====================================================================
-- SAHYADRI BAZAR — Migration 3: checkout, payments, order workflow,
-- stock, delivery and customer features.
--
-- Rule: prices, totals, stock and order status are only ever computed
-- and changed here, on the server. Clients never insert orders,
-- payments or stock rows directly (RLS blocks it).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Small internal helpers
-- ---------------------------------------------------------------------
create or replace function private.raise_app_error(p_code text, p_message text, p_detail jsonb default null)
returns void language plpgsql
set search_path = ''
as $$
begin
  -- Clients read error.code = 'P0001', error.message = p_code, error.details = JSON
  raise exception using
    errcode = 'P0001',
    message = p_code,
    detail  = coalesce(p_detail, '{}'::jsonb)::text,
    hint    = p_message;
end $$;

create or replace function private.next_order_number()
returns text language sql volatile security definer set search_path = ''
as $$
  select 'SB' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD') || '-' ||
         lpad((nextval('public.order_number_seq') % 1000000)::text, 6, '0')
$$;

create or replace function private.current_delivery_charge(p_village_id uuid)
returns public.delivery_charges
language sql stable security definer set search_path = ''
as $$
  select * from public.delivery_charges
   where village_id = p_village_id and effective_to is null
   limit 1
$$;

create or replace function private.variant_label(p_unit public.unit_type, p_size numeric, p_label text)
returns text language sql immutable set search_path = ''
as $$
  select coalesce(nullif(p_label, ''),
    trim(to_char(p_size, 'FM999990.###')) || ' ' ||
    case p_unit
      when 'gram' then 'g' when 'kilogram' then 'kg' when 'millilitre' then 'ml'
      when 'litre' then 'L' when 'packet' then 'packet' when 'piece' then 'pc'
      when 'box' then 'box' when 'bottle' then 'bottle' end)
$$;

-- Coupon evaluation. Returns discount 0 + an error code when not usable.
create or replace function private.evaluate_coupon(p_customer_id uuid, p_code text, p_subtotal numeric)
returns table (coupon_id uuid, discount numeric, error text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  cp public.coupons;
  v_used int;
  v_prev_orders int;
  v_discount numeric;
begin
  if p_code is null or trim(p_code) = '' then
    return query select null::uuid, 0::numeric, null::text; return;
  end if;

  select * into cp from public.coupons where lower(code::text) = lower(trim(p_code));
  if not found or not cp.is_active then
    return query select null::uuid, 0::numeric, 'COUPON_INVALID'; return;
  end if;
  if now() < cp.valid_from or (cp.valid_until is not null and now() > cp.valid_until) then
    return query select cp.id, 0::numeric, 'COUPON_EXPIRED'; return;
  end if;
  if cp.usage_limit is not null and cp.times_used >= cp.usage_limit then
    return query select cp.id, 0::numeric, 'COUPON_LIMIT_REACHED'; return;
  end if;
  if p_subtotal < cp.min_order_amount then
    return query select cp.id, 0::numeric, 'COUPON_MIN_ORDER'; return;
  end if;

  select count(*) into v_used from public.coupon_redemptions r
   where r.coupon_id = cp.id and r.customer_id = p_customer_id;
  if v_used >= cp.per_customer_limit then
    return query select cp.id, 0::numeric, 'COUPON_ALREADY_USED'; return;
  end if;

  if cp.first_order_only then
    select count(*) into v_prev_orders from public.orders o
     where o.customer_id = p_customer_id and o.stock_committed;
    if v_prev_orders > 0 then
      return query select cp.id, 0::numeric, 'COUPON_FIRST_ORDER_ONLY'; return;
    end if;
  end if;

  v_discount := case cp.discount_type
                  when 'percent' then round(p_subtotal * cp.discount_value / 100, 2)
                  else cp.discount_value end;
  if cp.max_discount is not null then v_discount := least(v_discount, cp.max_discount); end if;
  -- Razorpay needs at least ₹1, so never discount the full item value
  v_discount := greatest(0, least(v_discount, p_subtotal - 1));

  return query select cp.id, v_discount, null::text;
end $$;

-- Prices the caller's cart for an address. Shared by preview_checkout
-- and place_order so the customer always sees exactly what they pay.
create or replace function private.price_cart(p_customer_id uuid, p_address_id uuid, p_coupon_code text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  a public.addresses;
  vil public.villages;
  dc public.delivery_charges;
  s public.shop_settings;
  v_items jsonb;
  v_issues jsonb := '[]'::jsonb;
  v_mrp_total numeric := 0;
  v_subtotal numeric := 0;
  v_delivery numeric := 0;
  v_coupon record;
  v_count int;
begin
  select * into s from public.shop_settings where id = 1;

  select coalesce(jsonb_agg(x order by x ->> 'name'), '[]'::jsonb),
         coalesce(sum((x ->> 'mrp')::numeric * (x ->> 'quantity')::int), 0),
         coalesce(sum((x ->> 'line_total')::numeric), 0),
         count(*)
    into v_items, v_mrp_total, v_subtotal, v_count
    from (
      select jsonb_build_object(
               'cart_item_id', ci.id,
               'variant_id', v.id,
               'product_id', p.id,
               'name', p.name_en,
               'name_mr', p.name_mr,
               'name_hi', p.name_hi,
               'variant_label', private.variant_label(v.unit, v.unit_size, v.label),
               'quantity', ci.quantity,
               'mrp', v.mrp,
               'unit_price', v.selling_price,
               'line_total', v.selling_price * ci.quantity,
               'available_qty', v.available_qty,
               'max_per_order', v.max_per_order,
               'problem', case
                 when not (v.is_active and p.is_active and p.deleted_at is null and c.is_active) then 'UNAVAILABLE'
                 when v.available_qty = 0 then 'OUT_OF_STOCK'
                 when ci.quantity > v.available_qty then 'INSUFFICIENT_STOCK'
                 when ci.quantity > v.max_per_order then 'MAX_PER_ORDER'
               end) as x
        from public.carts ct
        join public.cart_items ci on ci.cart_id = ct.id
        join public.product_variants v on v.id = ci.variant_id
        join public.products p on p.id = v.product_id
        join public.categories c on c.id = p.category_id
       where ct.customer_id = p_customer_id
    ) q;

  select coalesce(jsonb_agg(jsonb_build_object('variant_id', i ->> 'variant_id', 'name', i ->> 'name',
                                                'problem', i ->> 'problem', 'available_qty', i -> 'available_qty',
                                                'max_per_order', i -> 'max_per_order')), '[]'::jsonb)
    into v_issues
    from jsonb_array_elements(v_items) i
   where i ->> 'problem' is not null;

  if v_count = 0 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('problem', 'CART_EMPTY'));
  end if;

  if p_address_id is not null then
    select * into a from public.addresses where id = p_address_id and customer_id = p_customer_id and not is_deleted;
    if not found then
      v_issues := v_issues || jsonb_build_array(jsonb_build_object('problem', 'ADDRESS_INVALID'));
    else
      select * into vil from public.villages where id = a.village_id;
      if not vil.is_active or vil.deleted_at is not null then
        v_issues := v_issues || jsonb_build_array(jsonb_build_object('problem', 'VILLAGE_NOT_SERVICEABLE', 'village', vil.name_en));
      else
        dc := private.current_delivery_charge(vil.id);
        if dc.id is null then
          v_issues := v_issues || jsonb_build_array(jsonb_build_object('problem', 'DELIVERY_CHARGE_NOT_SET', 'village', vil.name_en));
        else
          v_delivery := case when dc.free_delivery_above is not null and v_subtotal >= dc.free_delivery_above
                             then 0 else dc.charge end;
        end if;
      end if;
    end if;
  end if;

  select * into v_coupon from private.evaluate_coupon(p_customer_id, p_coupon_code, v_subtotal);
  if v_coupon.error is not null then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('problem', v_coupon.error, 'coupon', p_coupon_code));
  end if;

  if v_count > 0 and v_subtotal < s.min_order_amount then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object(
      'problem', 'MIN_ORDER_NOT_MET', 'min_order_amount', s.min_order_amount, 'short_by', s.min_order_amount - v_subtotal));
  end if;

  return jsonb_build_object(
    'items', v_items,
    'items_mrp_total', v_mrp_total,
    'items_subtotal', v_subtotal,
    'product_discount', v_mrp_total - v_subtotal,
    'coupon_id', v_coupon.coupon_id,
    'coupon_code', case when v_coupon.error is null and v_coupon.coupon_id is not null then upper(trim(p_coupon_code)) end,
    'coupon_discount', coalesce(v_coupon.discount, 0),
    'delivery_charge', v_delivery,
    'free_delivery_above', dc.free_delivery_above,
    'village_id', vil.id,
    'village_name', vil.name_en,
    'est_delivery_minutes', vil.est_delivery_minutes,
    'total_amount', v_subtotal - coalesce(v_coupon.discount, 0) + v_delivery,
    'min_order_amount', s.min_order_amount,
    'issues', v_issues,
    'can_checkout', jsonb_array_length(v_issues) = 0
  );
end $$;

-- Releases stock reserved by an unpaid order (expiry / failure / cancel).
create or replace function private.release_reservation(p_order_id uuid, p_new_status public.order_status, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order_id for update;
  if o.status <> 'pending_payment' then return; end if;

  update public.inventory inv
     set quantity_reserved = greatest(0, inv.quantity_reserved - oi.quantity)
    from public.order_items oi
   where oi.order_id = p_order_id and inv.variant_id = oi.variant_id;

  update public.orders set status = p_new_status,
         cancelled_at = case when p_new_status = 'cancelled' then now() else cancelled_at end
   where id = p_order_id;

  insert into public.delivery_status_history (order_id, from_status, to_status, note, changed_by)
  values (p_order_id, 'pending_payment', p_new_status, p_note, auth.uid());
end $$;

-- Restores stock of a paid order that is rejected/cancelled before dispatch.
create or replace function private.restore_committed_stock(p_order_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  for r in
    select oi.variant_id, oi.quantity from public.order_items oi
     where oi.order_id = p_order_id and oi.variant_id is not null
     order by oi.variant_id
  loop
    update public.inventory set quantity_on_hand = quantity_on_hand + r.quantity
     where variant_id = r.variant_id;
    insert into public.inventory_movements (variant_id, movement_type, quantity, balance_after, order_id, reason, created_by)
    select r.variant_id, 'cancellation', r.quantity, quantity_on_hand, p_order_id, p_reason, auth.uid()
      from public.inventory where variant_id = r.variant_id;
  end loop;
  update public.orders set stock_committed = false where id = p_order_id;
end $$;

-- ---------------------------------------------------------------------
-- CUSTOMER: checkout
-- ---------------------------------------------------------------------
create or replace function public.preview_checkout(p_address_id uuid default null, p_coupon_code text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then perform private.raise_app_error('NOT_AUTHENTICATED', 'Please log in'); end if;
  return private.price_cart(auth.uid(), p_address_id, p_coupon_code)
         || jsonb_build_object('shop', public.get_shop_status());
end $$;

create or replace function public.place_order(
  p_address_id    uuid,
  p_coupon_code   text default null,
  p_notes         text default null,
  p_scheduled_for timestamptz default null
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.shop_settings;
  a public.addresses;
  vil public.villages;
  v_price jsonb;
  v_order_id uuid;
  v_order_number text;
  v_expires timestamptz;
  r record;
  v_short jsonb;
begin
  if v_uid is null then perform private.raise_app_error('NOT_AUTHENTICATED', 'Please log in'); end if;
  if not exists (select 1 from public.customers where id = v_uid) then
    perform private.raise_app_error('NOT_A_CUSTOMER', 'Only customer accounts can place orders');
  end if;

  select * into s from public.shop_settings where id = 1;

  -- Shop timing / scheduled orders
  if p_scheduled_for is not null then
    if not s.allow_scheduled_orders then
      perform private.raise_app_error('SCHEDULING_DISABLED', 'Scheduled orders are not enabled');
    end if;
    if p_scheduled_for < now() + interval '30 minutes'
       or p_scheduled_for > now() + make_interval(days => s.max_schedule_days_ahead + 1) then
      perform private.raise_app_error('SCHEDULE_OUT_OF_RANGE', 'Choose a time within the allowed window');
    end if;
    if not public.is_shop_open(p_scheduled_for) then
      perform private.raise_app_error('SCHEDULE_SHOP_CLOSED', 'The shop is closed at the chosen time');
    end if;
  elsif not public.is_shop_open(now()) then
    perform private.raise_app_error('SHOP_CLOSED', s.closed_message_en, public.get_shop_status());
  end if;

  -- One unpaid order at a time: release any earlier pending order
  for r in select id from public.orders where customer_id = v_uid and status = 'pending_payment' loop
    perform private.release_reservation(r.id, 'cancelled', 'Superseded by a new checkout');
  end loop;

  -- Lock stock rows for everything in the cart (ordered to avoid deadlocks)
  perform 1 from public.inventory inv
    join public.cart_items ci on ci.variant_id = inv.variant_id
    join public.carts ct on ct.id = ci.cart_id
   where ct.customer_id = v_uid
   order by inv.variant_id
     for update of inv;

  v_price := private.price_cart(v_uid, p_address_id, p_coupon_code);
  if p_address_id is null then
    v_price := jsonb_set(v_price, '{issues}', (v_price -> 'issues') || '[{"problem":"ADDRESS_REQUIRED"}]'::jsonb);
  end if;
  if jsonb_array_length(v_price -> 'issues') > 0 then
    perform private.raise_app_error('CHECKOUT_BLOCKED', 'Please fix the items in your cart', v_price -> 'issues');
  end if;

  select * into a from public.addresses where id = p_address_id;
  select * into vil from public.villages where id = a.village_id;

  v_order_number := private.next_order_number();
  v_expires := now() + make_interval(mins => s.payment_window_minutes);

  insert into public.orders (
    order_number, customer_id, address_id, village_id, delivery_address, status, payment_status,
    items_mrp_total, items_subtotal, product_discount, coupon_id, coupon_code, coupon_discount,
    delivery_charge, total_amount, customer_notes, scheduled_for, payment_expires_at)
  values (
    v_order_number, v_uid, a.id, vil.id,
    jsonb_build_object(
      'recipient_name', a.recipient_name, 'phone', a.phone, 'line1', a.line1, 'line2', a.line2,
      'landmark', a.landmark, 'village', vil.name_en, 'village_mr', vil.name_mr, 'pincode', coalesce(a.pincode, vil.pincode),
      'latitude', a.latitude, 'longitude', a.longitude, 'instructions', a.delivery_instructions),
    'pending_payment', 'created',
    (v_price ->> 'items_mrp_total')::numeric,
    (v_price ->> 'items_subtotal')::numeric,
    (v_price ->> 'product_discount')::numeric,
    nullif(v_price ->> 'coupon_id', '')::uuid,
    v_price ->> 'coupon_code',
    (v_price ->> 'coupon_discount')::numeric,
    (v_price ->> 'delivery_charge')::numeric,
    (v_price ->> 'total_amount')::numeric,
    nullif(trim(p_notes), ''),
    p_scheduled_for,
    v_expires)
  returning id into v_order_id;

  -- Items + cost snapshot + reservation
  for r in
    select (i ->> 'variant_id')::uuid as variant_id, (i ->> 'product_id')::uuid as product_id,
           i ->> 'name' as name, i ->> 'variant_label' as label, (i ->> 'quantity')::int as qty,
           (i ->> 'mrp')::numeric as mrp, (i ->> 'unit_price')::numeric as price
      from jsonb_array_elements(v_price -> 'items') i
  loop
    with ins as (
      insert into public.order_items (order_id, variant_id, product_id, product_name, variant_label, unit, unit_size,
                                      quantity, mrp, unit_price, line_total)
      select v_order_id, v.id, r.product_id, r.name, r.label, v.unit, v.unit_size, r.qty, r.mrp, r.price, r.price * r.qty
        from public.product_variants v where v.id = r.variant_id
      returning id
    )
    insert into public.order_item_costs (order_item_id, purchase_price)
    select ins.id, inv.purchase_price from ins, public.inventory inv where inv.variant_id = r.variant_id;

    update public.inventory set quantity_reserved = quantity_reserved + r.qty
     where variant_id = r.variant_id and quantity_on_hand - quantity_reserved >= r.qty;
    if not found then
      v_short := jsonb_build_array(jsonb_build_object('variant_id', r.variant_id, 'name', r.name, 'problem', 'INSUFFICIENT_STOCK'));
      perform private.raise_app_error('CHECKOUT_BLOCKED', 'Stock changed, please review your cart', v_short);
    end if;
  end loop;

  insert into public.delivery_status_history (order_id, from_status, to_status, note, changed_by)
  values (v_order_id, null, 'pending_payment', 'Order created, awaiting payment', v_uid);

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'total_amount', (v_price ->> 'total_amount')::numeric,
    'amount_paise', ((v_price ->> 'total_amount')::numeric * 100)::bigint,
    'payment_expires_at', v_expires
  );
end $$;

-- ---------------------------------------------------------------------
-- PAYMENTS (service_role only — called by Edge Functions holding the
-- Razorpay secret. Never callable from a browser or app.)
-- ---------------------------------------------------------------------

-- Edge function "create-payment" creates a Razorpay order, then records it.
create or replace function public.register_razorpay_order(p_order_id uuid, p_razorpay_order_id text, p_amount numeric)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare o public.orders; v_id uuid;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then perform private.raise_app_error('ORDER_NOT_FOUND', 'Order not found'); end if;
  if o.status <> 'pending_payment' then perform private.raise_app_error('ORDER_NOT_PAYABLE', 'Order is not awaiting payment'); end if;
  if o.payment_expires_at < now() then perform private.raise_app_error('PAYMENT_WINDOW_EXPIRED', 'Payment time is over, please checkout again'); end if;
  if p_amount <> o.total_amount then perform private.raise_app_error('AMOUNT_MISMATCH', 'Amount does not match order total'); end if;

  insert into public.payments (order_id, razorpay_order_id, amount, status)
  values (o.id, p_razorpay_order_id, o.total_amount, 'created')
  on conflict (razorpay_order_id) do update set updated_at = now()
  returning id into v_id;

  insert into public.payment_transactions (payment_id, order_id, event_type, amount, status, payload)
  values (v_id, o.id, 'razorpay_order_created', o.total_amount, 'created', jsonb_build_object('razorpay_order_id', p_razorpay_order_id));

  return jsonb_build_object('payment_id', v_id, 'razorpay_order_id', p_razorpay_order_id, 'amount', o.total_amount);
end $$;

-- Issues invoice number in Indian financial year (Apr–Mar).
create or replace function private.issue_invoice(p_order_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  o public.orders;
  v_local date := (now() at time zone 'Asia/Kolkata')::date;
  v_start int := case when extract(month from v_local) >= 4 then extract(year from v_local)::int else extract(year from v_local)::int - 1 end;
  v_fy text := v_start || '-' || lpad(((v_start + 1) % 100)::text, 2, '0');
  v_n int;
  v_prefix text;
  v_id uuid;
begin
  select id into v_id from public.invoices where order_id = p_order_id;
  if found then return v_id; end if;
  select * into o from public.orders where id = p_order_id;
  select invoice_prefix into v_prefix from public.shop_settings where id = 1;

  insert into public.invoice_counters (financial_year, last_number) values (v_fy, 1)
  on conflict (financial_year) do update set last_number = public.invoice_counters.last_number + 1
  returning last_number into v_n;

  insert into public.invoices (order_id, invoice_number, financial_year, amount)
  values (p_order_id, coalesce(v_prefix, 'SB') || '/' || v_fy || '/' || lpad(v_n::text, 6, '0'), v_fy, o.total_amount)
  returning id into v_id;
  return v_id;
end $$;

-- Called by both the client-verify edge function (after checking the
-- Razorpay signature) and the webhook (after checking the webhook
-- signature). Fully idempotent: safe to call any number of times.
create or replace function public.confirm_payment(
  p_razorpay_order_id   text,
  p_razorpay_payment_id text,
  p_amount              numeric,
  p_method              text default null,
  p_vpa                 text default null,
  p_source              text default 'webhook',      -- 'webhook' | 'client_verify' | 'reconcile'
  p_event_id            text default null,           -- x-razorpay-event-id for webhooks
  p_payload             jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  pay public.payments;
  o   public.orders;
  r   record;
  v_inserted bigint;
  v_ok boolean := true;
begin
  -- Event-level idempotency (same webhook delivered twice)
  insert into public.payment_transactions (order_id, event_type, razorpay_event_id, razorpay_payment_id, amount, status, signature_valid, payload)
  values (null, 'payment_captured:' || p_source, p_event_id, p_razorpay_payment_id, p_amount, 'captured', true, coalesce(p_payload, '{}'::jsonb))
  on conflict (razorpay_event_id) do nothing
  returning id into v_inserted;
  if v_inserted is null then
    return jsonb_build_object('result', 'duplicate_event');
  end if;

  select * into pay from public.payments where razorpay_order_id = p_razorpay_order_id for update;
  if not found then
    perform private.raise_app_error('PAYMENT_NOT_FOUND', 'Unknown Razorpay order');
  end if;
  update public.payment_transactions set payment_id = pay.id, order_id = pay.order_id where id = v_inserted;

  select * into o from public.orders where id = pay.order_id for update;

  -- Already confirmed with this payment id
  if pay.status = 'captured' and pay.razorpay_payment_id = p_razorpay_payment_id then
    return jsonb_build_object('result', 'already_confirmed', 'order_id', o.id, 'order_number', o.order_number);
  end if;

  -- A second, different successful payment for an order already paid
  if pay.status = 'captured' or o.payment_status = 'captured' then
    insert into public.payment_transactions (payment_id, order_id, event_type, razorpay_payment_id, amount, status, payload)
    values (pay.id, o.id, 'duplicate_payment_detected', p_razorpay_payment_id, p_amount, 'refund_required', p_payload);
    return jsonb_build_object('result', 'duplicate_payment', 'action', 'refund',
                              'razorpay_payment_id', p_razorpay_payment_id, 'amount', p_amount);
  end if;

  if p_amount <> pay.amount then
    insert into public.payment_transactions (payment_id, order_id, event_type, razorpay_payment_id, amount, status, payload)
    values (pay.id, o.id, 'amount_mismatch', p_razorpay_payment_id, p_amount, 'refund_required', p_payload);
    return jsonb_build_object('result', 'amount_mismatch', 'action', 'refund',
                              'razorpay_payment_id', p_razorpay_payment_id, 'amount', p_amount);
  end if;

  update public.payments
     set status = 'captured', razorpay_payment_id = p_razorpay_payment_id,
         method = coalesce(p_method, method), vpa = coalesce(p_vpa, vpa), verified_at = now()
   where id = pay.id;

  -- Lock stock rows in a stable order
  perform 1 from public.inventory inv join public.order_items oi on oi.variant_id = inv.variant_id
   where oi.order_id = o.id order by inv.variant_id for update of inv;

  if o.status = 'pending_payment' then
    -- Normal path: turn reservation into a real deduction
    for r in select variant_id, quantity from public.order_items where order_id = o.id and variant_id is not null order by variant_id loop
      update public.inventory
         set quantity_on_hand = quantity_on_hand - r.quantity,
             quantity_reserved = greatest(0, quantity_reserved - r.quantity)
       where variant_id = r.variant_id;
    end loop;
  elsif o.status in ('expired', 'payment_failed') then
    -- Late payment after the payment window closed: take stock if still there.
    -- (Cancelled/superseded orders are never revived — they are refunded.)
    for r in select variant_id, quantity from public.order_items where order_id = o.id and variant_id is not null order by variant_id loop
      perform 1 from public.inventory
       where variant_id = r.variant_id and quantity_on_hand - quantity_reserved >= r.quantity;
      if not found then v_ok := false; end if;
    end loop;
    if v_ok then
      for r in select variant_id, quantity from public.order_items where order_id = o.id and variant_id is not null order by variant_id loop
        update public.inventory set quantity_on_hand = quantity_on_hand - r.quantity where variant_id = r.variant_id;
      end loop;
    end if;
  else
    v_ok := false;
  end if;

  if not v_ok then
    update public.orders
       set payment_status = 'refund_pending',
           status = case when status = 'pending_payment' then 'cancelled'::public.order_status else status end,
           cancellation_reason = coalesce(cancellation_reason, 'Payment received after order closed / stock unavailable'),
           cancelled_at = coalesce(cancelled_at, now())
     where id = o.id;
    update public.payments set status = 'refund_pending' where id = pay.id;
    return jsonb_build_object('result', 'order_closed', 'action', 'refund', 'order_id', o.id,
                              'razorpay_payment_id', p_razorpay_payment_id, 'amount', p_amount);
  end if;

  insert into public.inventory_movements (variant_id, movement_type, quantity, balance_after, unit_cost, order_id, reason)
  select oi.variant_id, 'sale', -oi.quantity, inv.quantity_on_hand, oc.purchase_price, o.id, 'Order ' || o.order_number
    from public.order_items oi
    join public.inventory inv on inv.variant_id = oi.variant_id
    left join public.order_item_costs oc on oc.order_item_id = oi.id
   where oi.order_id = o.id;

  update public.orders
     set status = 'placed', payment_status = 'captured', stock_committed = true, placed_at = now(),
         cancelled_at = null, cancellation_reason = null
   where id = o.id;

  insert into public.delivery_status_history (order_id, from_status, to_status, note)
  values (o.id, o.status, 'placed', 'Payment verified (' || p_source || ')');

  if o.coupon_id is not null then
    insert into public.coupon_redemptions (coupon_id, customer_id, order_id, amount)
    values (o.coupon_id, o.customer_id, o.id, o.coupon_discount) on conflict (order_id) do nothing;
    update public.coupons set times_used = times_used + 1 where id = o.coupon_id;
  end if;

  update public.customers set total_orders = total_orders + 1, total_spent = total_spent + o.total_amount
   where id = o.customer_id;

  -- Empty the cart lines that were bought
  delete from public.cart_items ci using public.carts ct, public.order_items oi
   where ci.cart_id = ct.id and ct.customer_id = o.customer_id
     and oi.order_id = o.id and oi.variant_id = ci.variant_id;
  update public.carts set coupon_code = null where customer_id = o.customer_id;

  perform private.issue_invoice(o.id);

  return jsonb_build_object('result', 'confirmed', 'order_id', o.id, 'order_number', o.order_number);
end $$;

create or replace function public.record_payment_failure(
  p_razorpay_order_id text, p_razorpay_payment_id text, p_reason text,
  p_event_id text default null, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare pay public.payments;
begin
  select * into pay from public.payments where razorpay_order_id = p_razorpay_order_id for update;
  insert into public.payment_transactions (payment_id, order_id, event_type, razorpay_event_id, razorpay_payment_id, status, payload)
  values (pay.id, pay.order_id, 'payment_failed', p_event_id, p_razorpay_payment_id, 'failed',
          coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('reason', p_reason))
  on conflict (razorpay_event_id) do nothing;
  -- Keep the order open: the customer may retry within the payment window.
  if pay.id is not null and pay.status not in ('captured', 'refunded', 'refund_pending') then
    update public.payments set status = 'failed' where id = pay.id;
  end if;
  return jsonb_build_object('result', 'recorded');
end $$;

create or replace function public.record_refund(
  p_razorpay_payment_id text, p_razorpay_refund_id text, p_amount numeric,
  p_event_id text default null, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare pay public.payments; v_ins bigint; v_total numeric;
begin
  select * into pay from public.payments where razorpay_payment_id = p_razorpay_payment_id for update;
  insert into public.payment_transactions (payment_id, order_id, event_type, razorpay_event_id, razorpay_payment_id, razorpay_refund_id, amount, status, payload)
  values (pay.id, pay.order_id, 'refund_processed', p_event_id, p_razorpay_payment_id, p_razorpay_refund_id, p_amount, 'refunded', coalesce(p_payload, '{}'::jsonb))
  on conflict (razorpay_event_id) do nothing
  returning id into v_ins;
  if v_ins is null or pay.id is null then return jsonb_build_object('result', 'ignored'); end if;

  -- Same refund id seen before through another path => don't double count
  if exists (select 1 from public.payment_transactions where razorpay_refund_id = p_razorpay_refund_id and id <> v_ins) then
    return jsonb_build_object('result', 'duplicate_refund');
  end if;

  v_total := least(pay.amount, pay.refunded_amount + p_amount);
  update public.payments
     set refunded_amount = v_total,
         status = case when v_total >= amount then 'refunded'::public.payment_status else 'partially_refunded'::public.payment_status end
   where id = pay.id;
  update public.orders
     set payment_status = case when v_total >= pay.amount then 'refunded'::public.payment_status else 'partially_refunded'::public.payment_status end
   where id = pay.order_id;
  return jsonb_build_object('result', 'recorded', 'refunded_amount', v_total);
end $$;

-- Run every minute (pg_cron) to free stock held by abandoned checkouts.
create or replace function public.expire_pending_orders()
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare r record; n int := 0;
begin
  for r in select id from public.orders
            where status = 'pending_payment' and payment_expires_at < now()
            order by payment_expires_at
            for update skip locked
  loop
    perform private.release_reservation(r.id, 'expired', 'Payment window elapsed');
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- ORDER WORKFLOW (owner / manager / staff / delivery / customer)
-- ---------------------------------------------------------------------
create or replace function public.update_order_status(p_order_id uuid, p_status public.order_status, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  o public.orders;
  v_uid uuid := auth.uid();
  v_is_staff boolean := private.is_staff();
  v_is_delivery boolean := private.is_delivery();
  v_allowed boolean := false;
begin
  if v_uid is null then perform private.raise_app_error('NOT_AUTHENTICATED', 'Please log in'); end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then perform private.raise_app_error('ORDER_NOT_FOUND', 'Order not found'); end if;

  if o.status = p_status then
    return jsonb_build_object('order_id', o.id, 'status', o.status, 'changed', false);
  end if;

  -- Who may move the order where
  if v_is_staff then
    v_allowed := (o.status, p_status) in (
      ('placed', 'accepted'), ('placed', 'rejected'),
      ('accepted', 'preparing'), ('accepted', 'packed'), ('preparing', 'packed'),
      ('packed', 'out_for_delivery'), ('out_for_delivery', 'delivered'),
      ('placed', 'cancelled'), ('accepted', 'cancelled'), ('preparing', 'cancelled'), ('packed', 'cancelled'),
      ('pending_payment', 'cancelled'));
  elsif v_is_delivery then
    v_allowed := private.is_assigned_to(o.id)
                 and (o.status, p_status) in (('packed', 'out_for_delivery'), ('out_for_delivery', 'delivered'));
  elsif o.customer_id = v_uid then
    -- Customers can cancel before the shop accepts
    v_allowed := p_status = 'cancelled' and o.status in ('pending_payment', 'placed');
  end if;

  if not v_allowed then
    perform private.raise_app_error('TRANSITION_NOT_ALLOWED',
      format('Cannot change order from %s to %s', o.status, p_status));
  end if;

  if p_status in ('rejected', 'cancelled') and coalesce(trim(p_note), '') = '' and o.status <> 'pending_payment' then
    perform private.raise_app_error('REASON_REQUIRED', 'Please give a reason');
  end if;

  if p_status = 'out_for_delivery' and not exists (
      select 1 from public.delivery_assignments where order_id = o.id and is_active) then
    perform private.raise_app_error('NO_DELIVERY_BOY', 'Assign a delivery boy first');
  end if;

  -- Unpaid order: just release the reservation
  if o.status = 'pending_payment' then
    perform private.release_reservation(o.id, 'cancelled', coalesce(p_note, 'Cancelled before payment'));
    update public.orders set cancelled_by = v_uid where id = o.id;
    return jsonb_build_object('order_id', o.id, 'status', 'cancelled', 'changed', true);
  end if;

  -- Paid order rejected/cancelled before dispatch: restore stock, flag refund
  if p_status in ('rejected', 'cancelled') then
    if o.stock_committed then
      perform private.restore_committed_stock(o.id, initcap(p_status::text) || ': ' || coalesce(p_note, ''));
    end if;
    update public.payments set status = 'refund_pending'
     where order_id = o.id and status = 'captured';
  end if;

  update public.orders set
    status = p_status,
    payment_status = case when p_status in ('rejected', 'cancelled') and payment_status = 'captured'
                          then 'refund_pending'::public.payment_status else payment_status end,
    rejection_reason = case when p_status = 'rejected' then p_note else rejection_reason end,
    cancellation_reason = case when p_status = 'cancelled' then p_note else cancellation_reason end,
    cancelled_by = case when p_status in ('rejected', 'cancelled') then v_uid else cancelled_by end,
    accepted_at = case when p_status = 'accepted' then now() else accepted_at end,
    packed_at = case when p_status = 'packed' then now() else packed_at end,
    dispatched_at = case when p_status = 'out_for_delivery' then now() else dispatched_at end,
    delivered_at = case when p_status = 'delivered' then now() else delivered_at end,
    cancelled_at = case when p_status in ('rejected', 'cancelled') then now() else cancelled_at end
  where id = o.id;

  if p_status = 'out_for_delivery' then
    update public.delivery_assignments set picked_up_at = now() where order_id = o.id and is_active;
  elsif p_status = 'delivered' then
    update public.delivery_assignments set delivered_at = now() where order_id = o.id and is_active;
  end if;

  insert into public.delivery_status_history (order_id, from_status, to_status, note, changed_by)
  values (o.id, o.status, p_status, nullif(trim(p_note), ''), v_uid);

  return jsonb_build_object('order_id', o.id, 'status', p_status, 'changed', true,
                            'refund_required', p_status in ('rejected', 'cancelled') and o.payment_status = 'captured');
end $$;

create or replace function public.assign_delivery_boy(p_order_id uuid, p_delivery_boy_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare o public.orders; v_id uuid;
begin
  if not private.is_staff() then perform private.raise_app_error('FORBIDDEN', 'Staff only'); end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then perform private.raise_app_error('ORDER_NOT_FOUND', 'Order not found'); end if;
  if o.status not in ('placed', 'accepted', 'preparing', 'packed') then
    perform private.raise_app_error('ORDER_NOT_ASSIGNABLE', 'Order cannot be assigned in status ' || o.status);
  end if;
  if not exists (select 1 from public.delivery_boys d join public.profiles p on p.id = d.id
                  where d.id = p_delivery_boy_id and p.role = 'delivery' and p.is_active) then
    perform private.raise_app_error('INVALID_DELIVERY_BOY', 'Not an active delivery boy');
  end if;

  update public.delivery_assignments set is_active = false, unassigned_at = now()
   where order_id = o.id and is_active and delivery_boy_id <> p_delivery_boy_id;

  select id into v_id from public.delivery_assignments where order_id = o.id and is_active;
  if v_id is null then
    insert into public.delivery_assignments (order_id, delivery_boy_id, assigned_by)
    values (o.id, p_delivery_boy_id, auth.uid()) returning id into v_id;
    insert into public.notifications (profile_id, order_id, channel, template_name, title, body, payload)
    select p_delivery_boy_id, null, ch, 'delivery_assigned', 'New delivery ' || o.order_number,
           (o.delivery_address ->> 'village') || ' — ₹' || o.total_amount,
           jsonb_build_object('order_id', o.id, 'order_number', o.order_number)
      from unnest(array['in_app', 'push']::public.notification_channel[]) ch;
  end if;
  return jsonb_build_object('assignment_id', v_id);
end $$;

-- ---------------------------------------------------------------------
-- STOCK (staff)
-- ---------------------------------------------------------------------
create or replace function public.adjust_stock(
  p_variant_id uuid,
  p_quantity   integer,                                   -- +received / -removed
  p_type       public.stock_movement_type default 'adjustment',
  p_reason     text default null,
  p_unit_cost  numeric default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare inv public.inventory;
begin
  if not private.is_staff() then perform private.raise_app_error('FORBIDDEN', 'Staff only'); end if;
  if p_type in ('sale', 'cancellation') then
    perform private.raise_app_error('INVALID_TYPE', 'Sales and cancellations are recorded automatically');
  end if;
  if p_quantity = 0 then perform private.raise_app_error('INVALID_QUANTITY', 'Quantity cannot be zero'); end if;
  if p_type = 'purchase' and p_quantity < 0 then perform private.raise_app_error('INVALID_QUANTITY', 'Purchases must be positive'); end if;
  if p_type in ('damage') and p_quantity > 0 then perform private.raise_app_error('INVALID_QUANTITY', 'Damage must be negative'); end if;

  select * into inv from public.inventory where variant_id = p_variant_id for update;
  if not found then perform private.raise_app_error('VARIANT_NOT_FOUND', 'Product variant not found'); end if;
  if inv.quantity_on_hand + p_quantity < inv.quantity_reserved then
    perform private.raise_app_error('STOCK_BELOW_RESERVED',
      format('Only %s can be removed; %s are reserved for unpaid orders', inv.quantity_on_hand - inv.quantity_reserved, inv.quantity_reserved));
  end if;

  update public.inventory
     set quantity_on_hand = quantity_on_hand + p_quantity,
         purchase_price = case when p_type = 'purchase' and p_unit_cost is not null then p_unit_cost else purchase_price end
   where variant_id = p_variant_id
  returning * into inv;

  insert into public.inventory_movements (variant_id, movement_type, quantity, balance_after, unit_cost, reason, created_by)
  values (p_variant_id, p_type, p_quantity, inv.quantity_on_hand, p_unit_cost, nullif(trim(p_reason), ''), auth.uid());

  return jsonb_build_object('variant_id', p_variant_id, 'on_hand', inv.quantity_on_hand,
                            'available', inv.quantity_on_hand - inv.quantity_reserved);
end $$;

-- ---------------------------------------------------------------------
-- USER / STAFF MANAGEMENT (owner)
-- Accounts are created by the "admin-create-user" edge function
-- (service role); this then sets the role and its detail row.
-- ---------------------------------------------------------------------
create or replace function public.set_user_role(p_user_id uuid, p_role public.app_role, p_designation text default null, p_vehicle text default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if auth.uid() is not null and not private.is_owner() then
    perform private.raise_app_error('FORBIDDEN', 'Owner only');
  end if;
  if p_user_id = auth.uid() then
    perform private.raise_app_error('FORBIDDEN', 'You cannot change your own role');
  end if;

  update public.profiles set role = p_role where id = p_user_id;
  if not found then perform private.raise_app_error('USER_NOT_FOUND', 'User not found'); end if;

  if p_role in ('owner', 'manager', 'staff') then
    insert into public.staff (id, designation, created_by) values (p_user_id, p_designation, auth.uid())
    on conflict (id) do update set designation = coalesce(excluded.designation, public.staff.designation);
  elsif p_role = 'delivery' then
    insert into public.delivery_boys (id, vehicle_number, created_by) values (p_user_id, p_vehicle, auth.uid())
    on conflict (id) do update set vehicle_number = coalesce(excluded.vehicle_number, public.delivery_boys.vehicle_number);
  end if;
  return jsonb_build_object('user_id', p_user_id, 'role', p_role);
end $$;

-- ---------------------------------------------------------------------
-- CUSTOMER FEATURES
-- ---------------------------------------------------------------------
create or replace function public.add_to_cart(p_variant_id uuid, p_quantity integer)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare v_cart uuid; v public.product_variants; v_qty int;
begin
  if auth.uid() is null then perform private.raise_app_error('NOT_AUTHENTICATED', 'Please log in'); end if;
  select id into v_cart from public.carts where customer_id = auth.uid();
  if v_cart is null then
    insert into public.carts (customer_id) values (auth.uid()) returning id into v_cart;
  end if;

  if p_quantity <= 0 then
    delete from public.cart_items where cart_id = v_cart and variant_id = p_variant_id;
    return jsonb_build_object('variant_id', p_variant_id, 'quantity', 0);
  end if;

  select * into v from public.product_variants where id = p_variant_id and is_active;
  if not found then perform private.raise_app_error('UNAVAILABLE', 'This item is not available'); end if;
  v_qty := least(p_quantity, v.max_per_order);
  if v_qty > v.available_qty then
    perform private.raise_app_error('INSUFFICIENT_STOCK', format('Only %s available', v.available_qty),
                                    jsonb_build_object('available_qty', v.available_qty));
  end if;

  insert into public.cart_items (cart_id, variant_id, quantity) values (v_cart, p_variant_id, v_qty)
  on conflict (cart_id, variant_id) do update set quantity = excluded.quantity;
  return jsonb_build_object('variant_id', p_variant_id, 'quantity', v_qty, 'capped', v_qty < p_quantity);
end $$;

-- Puts a past order's items back in the cart (clamped to stock).
create or replace function public.reorder(p_order_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare v_cart uuid; v_added int := 0; v_skipped jsonb := '[]'::jsonb; r record; v_qty int;
begin
  if not private.owns_order(p_order_id) then perform private.raise_app_error('ORDER_NOT_FOUND', 'Order not found'); end if;
  select id into v_cart from public.carts where customer_id = auth.uid();
  if v_cart is null then insert into public.carts (customer_id) values (auth.uid()) returning id into v_cart; end if;

  for r in
    select oi.product_name, oi.quantity, v.id as variant_id, v.available_qty, v.max_per_order,
           (v.is_active and p.is_active and p.deleted_at is null) as sellable
      from public.order_items oi
      left join public.product_variants v on v.id = oi.variant_id
      left join public.products p on p.id = v.product_id
     where oi.order_id = p_order_id
  loop
    v_qty := least(r.quantity, coalesce(r.available_qty, 0), coalesce(r.max_per_order, 0));
    if r.variant_id is null or not coalesce(r.sellable, false) or v_qty <= 0 then
      v_skipped := v_skipped || jsonb_build_array(r.product_name);
      continue;
    end if;
    insert into public.cart_items (cart_id, variant_id, quantity) values (v_cart, r.variant_id, v_qty)
    on conflict (cart_id, variant_id) do update set quantity = least(public.cart_items.quantity + excluded.quantity, r.max_per_order, r.available_qty);
    v_added := v_added + 1;
  end loop;
  return jsonb_build_object('added', v_added, 'skipped', v_skipped);
end $$;

create or replace function public.track_product_view(p_product_id uuid)
returns void
language sql volatile security definer set search_path = ''
as $$
  insert into public.recently_viewed (customer_id, product_id)
  select auth.uid(), p_product_id where auth.uid() is not null
     and exists (select 1 from public.customers where id = auth.uid())
  on conflict (customer_id, product_id) do update set viewed_at = now();
$$;

create or replace function public.search_products(p_query text, p_category_id uuid default null, p_limit int default 30, p_offset int default 0)
returns setof public.products
language sql stable security definer set search_path = ''
as $$
  select p.* from public.products p
    join public.categories c on c.id = p.category_id and c.is_active
   where p.is_active and p.deleted_at is null
     and (p_category_id is null or p.category_id = p_category_id)
     and (coalesce(trim(p_query), '') = ''
          or p.search_text like '%' || lower(trim(p_query)) || '%'
          or extensions.similarity(p.search_text, lower(trim(p_query))) > 0.2
          or lower(trim(p_query)) = any (p.tags))
   order by (case when coalesce(trim(p_query), '') = '' then 0
                  else extensions.similarity(p.search_text, lower(trim(p_query))) end) desc,
            p.is_featured desc, p.name_en
   limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
$$;

-- Products the calling customer buys most
create or replace function public.get_frequently_purchased(p_limit int default 12)
returns table (product_id uuid, times_ordered bigint, last_ordered_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select oi.product_id, count(distinct o.id), max(o.placed_at)
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    join public.products p on p.id = oi.product_id and p.is_active and p.deleted_at is null
   where o.customer_id = auth.uid() and o.stock_committed
   group by oi.product_id
   order by 2 desc, 3 desc
   limit least(greatest(p_limit, 1), 50)
$$;

-- Simple recommendations: best sellers (last 60 days) in the customer's
-- favourite categories that they haven't bought yet; falls back to
-- overall best sellers and featured items.
create or replace function public.get_recommended_products(p_limit int default 12)
returns table (product_id uuid, score numeric)
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select distinct oi.product_id, p.category_id
      from public.orders o join public.order_items oi on oi.order_id = o.id
      join public.products p on p.id = oi.product_id
     where o.customer_id = auth.uid() and o.stock_committed
  ),
  fav_cats as (select category_id, count(*) n from mine group by category_id),
  sellers as (
    select oi.product_id, sum(oi.quantity) qty
      from public.orders o join public.order_items oi on oi.order_id = o.id
     where o.stock_committed and o.placed_at > now() - interval '60 days'
     group by oi.product_id
  )
  select p.id,
         (coalesce(fc.n, 0) * 10 + coalesce(s.qty, 0) + case when p.is_featured then 5 else 0 end)::numeric as score
    from public.products p
    left join fav_cats fc on fc.category_id = p.category_id
    left join sellers s on s.product_id = p.id
   where p.is_active and p.deleted_at is null
     and not exists (select 1 from mine m where m.product_id = p.id)
     and exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active and v.available_qty > 0)
   order by score desc, p.name_en
   limit least(greatest(p_limit, 1), 50)
$$;

-- ---------------------------------------------------------------------
-- ADMIN REPORTS (staff)
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today_start timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v jsonb;
begin
  if not private.is_staff() then perform private.raise_app_error('FORBIDDEN', 'Staff only'); end if;

  select jsonb_build_object(
    'total_sales',   coalesce(sum(total_amount) filter (where sale), 0),
    'today_sales',   coalesce(sum(total_amount) filter (where sale and placed_at >= v_today_start), 0),
    'month_sales',   coalesce(sum(total_amount) filter (where sale and placed_at >= v_month_start), 0),
    'total_orders',  count(*) filter (where placed_at is not null),
    'today_orders',  count(*) filter (where placed_at >= v_today_start),
    'pending_orders',   count(*) filter (where status in ('placed', 'accepted', 'preparing', 'packed', 'out_for_delivery')),
    'new_orders',       count(*) filter (where status = 'placed'),
    'completed_orders', count(*) filter (where status = 'delivered'),
    'cancelled_orders', count(*) filter (where status in ('cancelled', 'rejected') and placed_at is not null),
    'refunds_pending',  count(*) filter (where payment_status = 'refund_pending')
  ) into v
  from (select o.*, (o.stock_committed and o.status not in ('cancelled', 'rejected')) as sale from public.orders o) x;

  return v || jsonb_build_object(
    'total_customers', (select count(*) from public.customers),
    'total_products',  (select count(*) from public.products where deleted_at is null),
    'low_stock_products', (select count(*) from public.inventory i join public.product_variants pv on pv.id = i.variant_id
                            where pv.is_active and i.quantity_on_hand - i.quantity_reserved <= i.low_stock_threshold),
    'out_of_stock_products', (select count(*) from public.inventory i join public.product_variants pv on pv.id = i.variant_id
                               where pv.is_active and i.quantity_on_hand - i.quantity_reserved = 0),
    'payments', (select jsonb_build_object(
                    'captured_count', count(*) filter (where status in ('captured', 'partially_refunded', 'refunded', 'refund_pending')),
                    'captured_amount', coalesce(sum(amount) filter (where status in ('captured', 'partially_refunded', 'refunded', 'refund_pending')), 0),
                    'refunded_amount', coalesce(sum(refunded_amount), 0),
                    'failed_count', count(*) filter (where status = 'failed'),
                    'today_amount', coalesce(sum(amount) filter (where verified_at >= v_today_start), 0))
                 from public.payments)
  );
end $$;

-- Day-wise sales with profit (uses purchase price snapshot)
create or replace function public.sales_report(p_from date, p_to date)
returns table (day date, orders bigint, revenue numeric, delivery_income numeric, coupon_discounts numeric, cost numeric, gross_profit numeric)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then perform private.raise_app_error('FORBIDDEN', 'Owner or manager only'); end if;
  return query
  with o as (
    select x.*, (x.placed_at at time zone 'Asia/Kolkata')::date d from public.orders x
     where x.stock_committed and x.status not in ('cancelled', 'rejected')
       and (x.placed_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  ),
  c as (
    select oi.order_id, sum(coalesce(oc.purchase_price, 0) * oi.quantity) cost
      from public.order_items oi left join public.order_item_costs oc on oc.order_item_id = oi.id
     where oi.order_id in (select id from o) group by oi.order_id
  )
  select o.d, count(*), sum(o.total_amount), sum(o.delivery_charge), sum(o.coupon_discount),
         sum(coalesce(c.cost, 0)), sum(o.items_subtotal - o.coupon_discount - coalesce(c.cost, 0))
    from o left join c on c.order_id = o.id
   group by o.d order by o.d;
end $$;

create or replace function public.inventory_report()
returns table (variant_id uuid, product_name text, category text, variant_label text, on_hand int, reserved int,
               available int, low_stock_threshold int, purchase_price numeric, selling_price numeric, mrp numeric,
               stock_value_cost numeric, stock_value_sale numeric, status text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_staff() then perform private.raise_app_error('FORBIDDEN', 'Staff only'); end if;
  return query
  select v.id, p.name_en, c.name_en, private.variant_label(v.unit, v.unit_size, v.label),
         i.quantity_on_hand, i.quantity_reserved, i.quantity_on_hand - i.quantity_reserved, i.low_stock_threshold,
         i.purchase_price, v.selling_price, v.mrp,
         i.quantity_on_hand * coalesce(i.purchase_price, 0), i.quantity_on_hand * v.selling_price,
         case when i.quantity_on_hand - i.quantity_reserved = 0 then 'out_of_stock'
              when i.quantity_on_hand - i.quantity_reserved <= i.low_stock_threshold then 'low_stock'
              else 'ok' end
    from public.inventory i
    join public.product_variants v on v.id = i.variant_id
    join public.products p on p.id = v.product_id and p.deleted_at is null
    join public.categories c on c.id = p.category_id
   order by (i.quantity_on_hand - i.quantity_reserved) - i.low_stock_threshold, p.name_en;
end $$;

-- Owner sets a village's delivery charge (keeps history).
create or replace function public.set_delivery_charge(p_village_id uuid, p_charge numeric, p_free_above numeric default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not private.is_admin() then perform private.raise_app_error('FORBIDDEN', 'Owner or manager only'); end if;
  update public.delivery_charges set effective_to = now() where village_id = p_village_id and effective_to is null;
  insert into public.delivery_charges (village_id, charge, free_delivery_above, created_by)
  values (p_village_id, p_charge, p_free_above, auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Function privileges
-- Supabase grants EXECUTE on new public functions to anon/authenticated
-- by default; lock down everything, then open what each role needs.
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

-- Public (logged out) — browsing
grant execute on function public.is_shop_open(timestamptz) to anon, authenticated;
grant execute on function public.get_shop_status() to anon, authenticated;
grant execute on function public.search_products(text, uuid, int, int) to anon, authenticated;

-- Logged-in users (each function checks role/ownership itself)
grant execute on function public.preview_checkout(uuid, text) to authenticated;
grant execute on function public.place_order(uuid, text, text, timestamptz) to authenticated;
grant execute on function public.add_to_cart(uuid, integer) to authenticated;
grant execute on function public.reorder(uuid) to authenticated;
grant execute on function public.track_product_view(uuid) to authenticated;
grant execute on function public.get_frequently_purchased(int) to authenticated;
grant execute on function public.get_recommended_products(int) to authenticated;
grant execute on function public.update_order_status(uuid, public.order_status, text) to authenticated;
grant execute on function public.assign_delivery_boy(uuid, uuid) to authenticated;
grant execute on function public.adjust_stock(uuid, integer, public.stock_movement_type, text, numeric) to authenticated;
grant execute on function public.set_user_role(uuid, public.app_role, text, text) to authenticated;
grant execute on function public.admin_dashboard_stats() to authenticated;
grant execute on function public.sales_report(date, date) to authenticated;
grant execute on function public.inventory_report() to authenticated;
grant execute on function public.set_delivery_charge(uuid, numeric, numeric) to authenticated;

-- Server only (Edge Functions with the service_role key)
grant execute on function public.register_razorpay_order(uuid, text, numeric) to service_role;
grant execute on function public.confirm_payment(text, text, numeric, text, text, text, text, jsonb) to service_role;
grant execute on function public.record_payment_failure(text, text, text, text, jsonb) to service_role;
grant execute on function public.record_refund(text, text, numeric, text, jsonb) to service_role;
grant execute on function public.expire_pending_orders() to service_role;

-- Private helpers: only RLS helpers need to be callable by API roles
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.my_role(), private.is_owner(), private.is_admin(), private.is_staff(),
                          private.is_delivery(), private.is_assigned_to(uuid), private.owns_order(uuid)
  to anon, authenticated;
grant execute on all functions in schema private to service_role;
