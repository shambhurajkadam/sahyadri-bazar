-- End-to-end test of SAHYADRI BAZAR schema on local Postgres.
-- Run after 00_supabase_stub.sql + all migrations. Stops on first failure.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

create schema test;
grant usage on schema test to anon, authenticated, service_role;

create function test.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), false);
end $$;

-- Runs SQL as the current role and asserts it fails; returns the error text
create function test.expect_error(p_sql text, p_contains text default null) returns text language plpgsql as $$
declare v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    v_msg := sqlerrm;
    if p_contains is not null and position(p_contains in v_msg) = 0 then
      raise exception 'Expected error containing "%" but got "%" for: %', p_contains, v_msg, p_sql;
    end if;
    return v_msg;
  end;
  raise exception 'Expected an error but statement succeeded: %', p_sql;
end $$;

create function test.ok(p_cond boolean, p_what text) returns text language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception 'FAILED: %', p_what; end if;
  return 'ok  ' || p_what;
end $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- Shop open all day for the test
update public.shop_timings set opens_at = '00:00', closes_at = '23:59';

-- ---------------------------------------------------------------- users
insert into auth.users (id, phone, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', '919800000001', '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-00000000000b', '919800000002', '{"full_name":"Shop Staff"}'),
  ('00000000-0000-0000-0000-00000000000c', '919800000003', '{"full_name":"Delivery Ravi"}'),
  ('00000000-0000-0000-0000-00000000000d', '919800000004', '{"full_name":"Delivery Amit"}'),
  ('00000000-0000-0000-0000-000000000001', '919811111111', '{"full_name":"Customer Sunita"}');
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000002', 'rahul@gmail.com', '{"name":"Customer Rahul"}');

select test.ok((select count(*) = 6 from public.profiles), 'signup trigger created 6 profiles');
select test.ok((select phone = '+919811111111' from public.profiles where id = '00000000-0000-0000-0000-000000000001'), 'phone normalised to E.164');
select test.ok((select count(*) = 6 from public.carts), 'each user got a cart');

-- Bootstrap first owner (service role / SQL editor)
update public.profiles set role = 'owner' where id = '00000000-0000-0000-0000-00000000000a';
insert into public.staff (id, designation) values ('00000000-0000-0000-0000-00000000000a', 'Owner');

-- ---------------------------------------------------------------- owner sets up
set role authenticated;
select test.as_user('00000000-0000-0000-0000-00000000000a');
select public.set_user_role('00000000-0000-0000-0000-00000000000b', 'staff', 'Counter', null) is not null;
select public.set_user_role('00000000-0000-0000-0000-00000000000c', 'delivery', null, 'MH11 AB 1234') is not null;
select public.set_user_role('00000000-0000-0000-0000-00000000000d', 'delivery', null, 'MH11 CD 5678') is not null;
select test.ok((select count(*) = 2 from public.delivery_boys), 'owner created 2 delivery boys');

insert into public.products (category_id, slug, name_en, name_mr, brand, tags)
select id, 'basmati-rice', 'Basmati Rice', 'बासमती तांदूळ', 'India Gate', '{rice,basmati}' from public.categories where slug = 'rice-grains';
insert into public.products (category_id, slug, name_en, name_mr, brand)
select id, 'groundnut-oil', 'Groundnut Oil', 'शेंगदाणा तेल', 'Fortune' from public.categories where slug = 'cooking-oil';

insert into public.product_variants (product_id, sku, unit, unit_size, mrp, selling_price, available_qty)
select id, 'RICE-1KG', 'kilogram', 1, 150, 135, 999 from public.products where slug = 'basmati-rice';
insert into public.product_variants (product_id, sku, unit, unit_size, mrp, selling_price, max_per_order)
select id, 'RICE-5KG', 'kilogram', 5, 700, 620, 3 from public.products where slug = 'basmati-rice';
insert into public.product_variants (product_id, sku, unit, unit_size, mrp, selling_price)
select id, 'OIL-1L', 'litre', 1, 210, 195 from public.products where slug = 'groundnut-oil';

select test.ok((select available_qty = 0 from public.product_variants where sku = 'RICE-1KG'), 'client cannot fake available_qty');
select test.ok((select count(*) = 3 from public.inventory), 'inventory rows auto-created');

select public.adjust_stock((select id from public.product_variants where sku = 'RICE-1KG'), 50, 'purchase', 'Opening stock', 110);
select public.adjust_stock((select id from public.product_variants where sku = 'RICE-5KG'), 10, 'purchase', 'Opening stock', 520);
select public.adjust_stock((select id from public.product_variants where sku = 'OIL-1L'),   8, 'purchase', 'Opening stock', 160);
select test.ok((select available_qty = 50 from public.product_variants where sku = 'RICE-1KG'), 'adjust_stock mirrors availability');
select test.expect_error($$update public.inventory set quantity_on_hand = 999$$, 'adjust_stock');

insert into public.coupons (code, discount_type, discount_value, max_discount, min_order_amount)
values ('WELCOME10', 'percent', 10, 50, 200);
reset role;

-- ---------------------------------------------------------------- anon browsing
set role anon;
select test.as_user(null);
select test.ok((select count(*) = 2 from public.products), 'anon sees products');
select test.ok((select count(*) = 4 from public.villages), 'anon sees active villages');
select test.ok((select count(*) = 0 from public.inventory), 'anon cannot read inventory');
select test.ok((select count(*) = 0 from public.coupons), 'anon cannot list coupons');
select test.ok((select public.get_shop_status() ->> 'is_open')::boolean, 'shop status open');
select test.ok((select count(*) >= 1 from public.search_products('basmat')), 'fuzzy search finds basmati');
select test.expect_error($$select public.place_order(null)$$, 'permission denied');
reset role;

-- ---------------------------------------------------------------- customer checkout
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select test.expect_error($$update public.profiles set role = 'owner' where id = auth.uid()$$, 'Only the owner');
select test.ok((select count(*) = 1 from public.profiles), 'customer sees only own profile');
update public.customers set total_spent = 99999 where id = auth.uid();
select test.ok((select total_spent = 0 from public.customers where id = auth.uid()), 'customer cannot edit own stats');

insert into public.addresses (customer_id, recipient_name, phone, village_id, line1, delivery_instructions)
select auth.uid(), 'Sunita Jadhav', '+919811111111', id, 'Near Hanuman temple, Main road', 'Call before arriving'
  from public.villages where name_en = 'Girvi';

select public.add_to_cart((select id from public.product_variants where sku = 'RICE-1KG'), 2);
select public.add_to_cart((select id from public.product_variants where sku = 'OIL-1L'), 1);
select test.expect_error($$select public.add_to_cart((select id from public.product_variants where sku = 'OIL-1L'), 9)$$, 'INSUFFICIENT_STOCK');

-- 2×135 + 195 = 465; coupon 10% = 46.50; Girvi delivery 20  => 438.50
select test.ok((select (public.preview_checkout((select id from public.addresses limit 1), 'welcome10') ->> 'total_amount')::numeric = 438.50),
               'preview total = 465 - 46.50 + 20');
select test.ok((select (public.preview_checkout((select id from public.addresses limit 1), 'NOPE') -> 'issues') @> '[{"problem":"COUPON_INVALID"}]'),
               'invalid coupon reported');
select public.place_order((select id from public.addresses limit 1), 'WELCOME10', 'Please pack well') ->> 'order_id' as order1 \gset
select test.ok((select status = 'pending_payment' and total_amount = 438.50 from public.orders where id = :'order1'), 'order created pending_payment');
select test.ok((select available_qty = 48 from public.product_variants where sku = 'RICE-1KG'), 'stock reserved at checkout');
select test.expect_error($$update public.orders set status = 'delivered'$$, 'permission denied');
select test.expect_error($$insert into public.payments (order_id, razorpay_order_id, amount) values ('$$ || :'order1' || $$', 'x', 1)$$, 'permission denied');
select test.expect_error($$select public.confirm_payment('order_x', 'pay_x', 438.50)$$, 'permission denied');
reset role;

-- ---------------------------------------------------------------- payment (edge function = service_role)
set role service_role;
select test.as_user(null);
select test.expect_error($$select public.register_razorpay_order('$$ || :'order1' || $$', 'order_RZP1', 100)$$, 'AMOUNT_MISMATCH');
select public.register_razorpay_order(:'order1', 'order_RZP1', 438.50) is not null;
select test.ok((select public.confirm_payment('order_RZP1', 'pay_AAA', 438.50, 'upi', 'sunita@okaxis', 'client_verify') ->> 'result') = 'confirmed', 'payment confirmed');
select test.ok((select public.confirm_payment('order_RZP1', 'pay_AAA', 438.50, 'upi', null, 'webhook', 'evt_1') ->> 'result') = 'already_confirmed', 'webhook after verify is idempotent');
select test.ok((select public.confirm_payment('order_RZP1', 'pay_AAA', 438.50, 'upi', null, 'webhook', 'evt_1') ->> 'result') = 'duplicate_event', 'same webhook twice ignored');
select test.ok((select public.confirm_payment('order_RZP1', 'pay_BBB', 438.50, 'upi', null, 'webhook', 'evt_2') ->> 'action') = 'refund', 'second payment flagged for refund');
reset role;

select test.ok((select status = 'placed' and payment_status = 'captured' and stock_committed from public.orders where id = :'order1'), 'order placed after payment');
select test.ok((select quantity_on_hand = 48 and quantity_reserved = 0 from public.inventory i join public.product_variants v on v.id = i.variant_id where v.sku = 'RICE-1KG'), 'stock deducted once');
select test.ok((select count(*) = 1 from public.inventory_movements where order_id = :'order1' and movement_type = 'sale' and variant_id = (select id from public.product_variants where sku = 'RICE-1KG')), 'one sale movement per line');
select test.ok((select invoice_number like 'SB/20__-__/000001' from public.invoices where order_id = :'order1'), 'invoice issued with FY number');
select test.ok((select count(*) = 0 from public.cart_items), 'cart emptied');
select test.ok((select times_used = 1 from public.coupons where code = 'WELCOME10'), 'coupon usage counted');
select test.ok((select count(*) from public.notifications where order_id = :'order1' and channel = 'whatsapp') = 3, 'whatsapp: placed + payment + invoice queued');
select test.ok((select count(*) >= 1 from public.notifications where template_name = 'new_order'), 'shop notified of new order');

-- ---------------------------------------------------------------- other customer isolation
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000002');
select test.ok((select count(*) = 0 from public.orders), 'other customer cannot see order');
select test.ok((select count(*) = 0 from public.order_items), 'other customer cannot see items');
select test.ok((select count(*) = 0 from public.addresses), 'other customer cannot see address');
select test.expect_error($$select public.update_order_status('$$ || :'order1' || $$', 'cancelled', 'x')$$, 'TRANSITION_NOT_ALLOWED');
select test.ok((select (public.preview_checkout(null, 'WELCOME10') -> 'issues') @> '[{"problem":"CART_EMPTY"}]'), 'empty cart blocked');

-- ---------------------------------------------------------------- staff + delivery
select test.as_user('00000000-0000-0000-0000-00000000000b');
select test.ok((select count(*) = 1 from public.orders), 'staff sees order');
select test.ok((select count(*) = 0 from public.order_item_costs), 'staff cannot see purchase cost snapshot');
select test.expect_error($$select public.update_order_status('$$ || :'order1' || $$', 'rejected')$$, 'REASON_REQUIRED');
select public.update_order_status(:'order1', 'accepted');
select public.update_order_status(:'order1', 'packed');
select test.expect_error($$select public.update_order_status('$$ || :'order1' || $$', 'out_for_delivery')$$, 'NO_DELIVERY_BOY');
select public.assign_delivery_boy(:'order1', '00000000-0000-0000-0000-00000000000c');
select test.expect_error($$select public.update_order_status('$$ || :'order1' || $$', 'delivered')$$, 'TRANSITION_NOT_ALLOWED');

select test.as_user('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from public.orders), 'unassigned delivery boy sees nothing');
select test.expect_error($$select public.update_order_status('$$ || :'order1' || $$', 'out_for_delivery')$$, 'TRANSITION_NOT_ALLOWED');

select test.as_user('00000000-0000-0000-0000-00000000000c');
select test.ok((select delivery_address ->> 'phone' = '+919811111111' and delivery_address ->> 'instructions' = 'Call before arriving' from public.orders), 'assigned boy sees address, phone, instructions');
select test.ok((select count(*) = 0 from public.addresses), 'delivery boy cannot browse addresses');
select test.ok((select count(*) = 0 from public.profiles where role = 'customer'), 'delivery boy cannot browse customers');
select public.update_order_status(:'order1', 'out_for_delivery');
select public.update_order_status(:'order1', 'delivered');
reset role;
select test.ok((select status = 'delivered' and delivered_at is not null from public.orders where id = :'order1'), 'order delivered');
select test.ok((select count(*) = 6 from public.delivery_status_history where order_id = :'order1'), 'full status history recorded');

-- ---------------------------------------------------------------- reorder, cancel after payment => stock restored + refund
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select test.ok((select (public.reorder(:'order1') ->> 'added')::int = 2), 'reorder puts 2 lines back in cart');
select test.ok((select count(*) = 2 from public.get_frequently_purchased()), 'frequently purchased works');
select public.place_order((select id from public.addresses limit 1)) ->> 'order_id' as order2 \gset
reset role;
set role service_role;
select public.register_razorpay_order(:'order2', 'order_RZP2', (select total_amount from public.orders where id = :'order2')) is not null;
select public.confirm_payment('order_RZP2', 'pay_CCC', (select total_amount from public.orders where id = :'order2'), 'upi', null, 'webhook', 'evt_3') ->> 'result';
reset role;
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select test.expect_error($$select public.update_order_status('$$ || :'order2' || $$', 'cancelled')$$, 'REASON_REQUIRED');
select public.update_order_status(:'order2', 'cancelled', 'Ordered by mistake');
reset role;
select test.ok((select status = 'cancelled' and payment_status = 'refund_pending' from public.orders where id = :'order2'), 'paid cancel => refund_pending');
select test.ok((select quantity_on_hand = 48 from public.inventory i join public.product_variants v on v.id = i.variant_id where v.sku = 'RICE-1KG'), 'stock restored after cancellation');
set role service_role;
select test.ok((select public.record_refund('pay_CCC', 'rfnd_1', (select total_amount from public.orders where id = :'order2'), 'evt_4') ->> 'result') = 'recorded', 'refund recorded');
select test.ok((select public.record_refund('pay_CCC', 'rfnd_1', 1, 'evt_5') ->> 'result') = 'duplicate_refund', 'same refund id not double counted');
reset role;
select test.ok((select payment_status = 'refunded' from public.orders where id = :'order2'), 'order marked refunded');

-- ---------------------------------------------------------------- abandoned checkout expires
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select public.add_to_cart((select id from public.product_variants where sku = 'RICE-5KG'), 3);
select public.place_order((select id from public.addresses limit 1)) ->> 'order_id' as order3 \gset
reset role;
select test.ok((select available_qty = 7 from public.product_variants where sku = 'RICE-5KG'), '3 x 5kg reserved');
update public.orders set payment_expires_at = now() - interval '1 minute' where id = :'order3';
set role service_role;
select test.ok((select public.expire_pending_orders() = 1), 'expiry job released 1 order');
reset role;
select test.ok((select status = 'expired' from public.orders where id = :'order3'), 'order expired');
select test.ok((select available_qty = 10 from public.product_variants where sku = 'RICE-5KG'), 'reservation released');
-- late payment arrives after expiry: stock still there => order revived
insert into public.payments (order_id, razorpay_order_id, amount) select id, 'order_RZP3', total_amount from public.orders where id = :'order3';
set role service_role;
select test.ok((select public.confirm_payment('order_RZP3', 'pay_DDD', (select total_amount from public.orders where id = :'order3')) ->> 'result') = 'confirmed', 'late payment with stock => confirmed');
reset role;
select test.ok((select available_qty = 7 from public.product_variants where sku = 'RICE-5KG'), 'late payment deducted stock');

-- ---------------------------------------------------------------- shop closed
update public.shop_settings set is_emergency_closed = true;
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select public.add_to_cart((select id from public.product_variants where sku = 'RICE-1KG'), 1);
select test.expect_error($$select public.place_order((select id from public.addresses limit 1))$$, 'SHOP_CLOSED');
select test.ok((select public.get_shop_status() ->> 'reason') = 'emergency', 'status reason = emergency');
reset role;
update public.shop_settings set is_emergency_closed = false;
insert into public.holidays (holiday_date, name) values ((now() at time zone 'Asia/Kolkata')::date, 'Diwali');
select test.ok((select not public.is_shop_open()), 'holiday closes shop');
delete from public.holidays;
update public.shop_timings set is_open = false where day_of_week = extract(dow from (now() at time zone 'Asia/Kolkata'))::int;
select test.ok((select public.get_shop_status() ->> 'reason') = 'weekly_holiday', 'weekly holiday detected');
update public.shop_timings set is_open = true;

-- ---------------------------------------------------------------- min order + inactive village
update public.shop_settings set min_order_amount = 1000;
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select test.ok((select (public.preview_checkout((select id from public.addresses limit 1)) -> 'issues') @> '[{"problem":"MIN_ORDER_NOT_MET"}]'), 'min order enforced');
reset role;
update public.shop_settings set min_order_amount = 0;
update public.villages set is_active = false where name_en = 'Girvi';
set role authenticated;
select test.as_user('00000000-0000-0000-0000-000000000001');
select test.ok((select (public.preview_checkout((select id from public.addresses limit 1)) -> 'issues') @> '[{"problem":"VILLAGE_NOT_SERVICEABLE"}]'), 'inactive village blocked');
reset role;
update public.villages set is_active = true;

-- ---------------------------------------------------------------- reports & audit
set role authenticated;
select test.as_user('00000000-0000-0000-0000-00000000000a');
select test.ok((select (public.admin_dashboard_stats() ->> 'completed_orders')::int = 1), 'dashboard: 1 completed');
select test.ok((select (public.admin_dashboard_stats() ->> 'cancelled_orders')::int = 1), 'dashboard: 1 cancelled');
select test.ok((select count(*) >= 1 from public.sales_report(current_date - 1, current_date + 1)), 'sales report has rows');
select test.ok((select count(*) = 3 from public.inventory_report()), 'inventory report lists 3 variants');
select test.ok((select count(*) > 0 from public.audit_logs where table_name = 'products'), 'audit log captured product changes');
select public.set_delivery_charge((select id from public.villages where name_en = 'Girvi'), 25, null);
select test.ok((select count(*) = 2 from public.delivery_charges where village_id = (select id from public.villages where name_en = 'Girvi')), 'delivery charge history kept');
select test.as_user('00000000-0000-0000-0000-00000000000b');
select test.ok((select count(*) = 0 from public.audit_logs), 'staff cannot read audit log');
select test.expect_error($$select public.sales_report(current_date, current_date)$$, 'FORBIDDEN');
update public.profiles set role = 'owner' where id = '00000000-0000-0000-0000-00000000000c';
select test.ok((select role = 'delivery' from public.profiles where id = '00000000-0000-0000-0000-00000000000c'), 'staff cannot promote anyone');
reset role;

select 'ALL TESTS PASSED';
