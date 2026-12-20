-- =====================================================================
-- SAHYADRI BAZAR — Migration 1: extensions, enums, tables, indexes
-- Target: Supabase (PostgreSQL 15+). All business tables live in public.
-- Money is stored as numeric(12,2) in INR. Times are timestamptz (UTC);
-- shop-local logic uses Asia/Kolkata.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
create type public.app_role as enum ('customer', 'owner', 'manager', 'staff', 'delivery');

create type public.unit_type as enum (
  'gram', 'kilogram', 'millilitre', 'litre', 'packet', 'piece', 'box', 'bottle'
);

create type public.order_status as enum (
  'pending_payment',   -- created, waiting for Razorpay payment
  'placed',            -- payment verified on backend, waiting for owner
  'accepted',
  'preparing',
  'packed',
  'out_for_delivery',  -- picked up by delivery boy
  'delivered',
  'rejected',          -- rejected by owner (refund required)
  'cancelled',         -- cancelled by customer/owner (refund if paid)
  'payment_failed',
  'expired'            -- payment window elapsed, reservation released
);

create type public.payment_status as enum (
  'created', 'authorized', 'captured', 'failed', 'refund_pending', 'refunded', 'partially_refunded'
);

create type public.discount_type as enum ('percent', 'flat');

create type public.notification_channel as enum ('whatsapp', 'push', 'in_app', 'sms');
create type public.notification_status as enum ('queued', 'sending', 'sent', 'failed', 'skipped');

create type public.stock_movement_type as enum (
  'purchase',      -- new stock received
  'sale',          -- deducted when payment confirmed
  'cancellation',  -- restored after eligible cancellation
  'adjustment',    -- manual correction
  'damage',
  'return'
);

create type public.lang_code as enum ('mr', 'hi', 'en');

-- ---------------------------------------------------------------------
-- Identity & people
-- ---------------------------------------------------------------------

-- One row per auth user. Role is the single source of truth for RBAC.
create table public.profiles (
  id              uuid primary key references auth.users(id) on delete cascade,
  role            public.app_role not null default 'customer',
  full_name       text check (char_length(full_name) <= 120),
  phone           text unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email           extensions.citext unique,
  avatar_path     text,                         -- storage path in "avatars" bucket
  preferred_lang  public.lang_code not null default 'mr',
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table public.customers (
  id                uuid primary key references public.profiles(id) on delete cascade,
  whatsapp_number   text check (whatsapp_number ~ '^\+[1-9][0-9]{7,14}$'),
  whatsapp_opt_in   boolean not null default true,
  default_address_id uuid,                      -- FK added after addresses
  total_orders      integer not null default 0,
  total_spent       numeric(12,2) not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table public.staff (
  id            uuid primary key references public.profiles(id) on delete cascade,
  designation   text,
  joined_on     date default current_date,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.delivery_boys (
  id              uuid primary key references public.profiles(id) on delete cascade,
  vehicle_number  text,
  is_available    boolean not null default true,
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Villages & delivery charges
-- ---------------------------------------------------------------------
create table public.villages (
  id                     uuid primary key default gen_random_uuid(),
  name_en                text not null,
  name_mr                text,
  name_hi                text,
  pincode                text check (pincode ~ '^[1-9][0-9]{5}$'),
  is_active              boolean not null default true,
  est_delivery_minutes   integer not null default 60 check (est_delivery_minutes between 5 and 2880),
  sort_order             integer not null default 0,
  deleted_at             timestamptz,           -- soft delete keeps old orders valid
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create unique index villages_name_en_uniq on public.villages (lower(name_en)) where deleted_at is null;

-- History-friendly: one current row per village (effective_to null).
create table public.delivery_charges (
  id                   uuid primary key default gen_random_uuid(),
  village_id           uuid not null references public.villages(id) on delete cascade,
  charge               numeric(12,2) not null check (charge >= 0),
  free_delivery_above  numeric(12,2) check (free_delivery_above is null or free_delivery_above > 0),
  effective_from       timestamptz not null default now(),
  effective_to         timestamptz,
  created_by           uuid references public.profiles(id),
  created_at           timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from)
);
create unique index delivery_charges_one_current on public.delivery_charges (village_id) where effective_to is null;

create table public.addresses (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references public.customers(id) on delete cascade,
  label         text not null default 'Home' check (char_length(label) <= 40),
  recipient_name text not null check (char_length(recipient_name) between 1 and 120),
  phone         text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  village_id    uuid not null references public.villages(id),
  line1         text not null check (char_length(line1) between 3 and 250),
  line2         text check (char_length(line2) <= 250),
  landmark      text check (char_length(landmark) <= 150),
  pincode       text check (pincode ~ '^[1-9][0-9]{5}$'),
  latitude      numeric(9,6) check (latitude between -90 and 90),
  longitude     numeric(9,6) check (longitude between -180 and 180),
  delivery_instructions text check (char_length(delivery_instructions) <= 300),
  is_deleted    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index addresses_customer_idx on public.addresses (customer_id) where not is_deleted;

alter table public.customers
  add constraint customers_default_address_fk
  foreign key (default_address_id) references public.addresses(id) on delete set null;

-- ---------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name_en     text not null,
  name_mr     text,
  name_hi     text,
  icon        text,
  image_path  text,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.products (
  id              uuid primary key default gen_random_uuid(),
  category_id     uuid not null references public.categories(id),
  slug            text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name_en         text not null check (char_length(name_en) between 2 and 160),
  name_mr         text,
  name_hi         text,
  description_en  text,
  description_mr  text,
  description_hi  text,
  brand           text,
  tags            text[] not null default '{}',
  is_active       boolean not null default true,   -- owner "availability" switch
  is_featured     boolean not null default false,
  deleted_at      timestamptz,
  search_text     text generated always as (
                    lower(coalesce(name_en,'') || ' ' || coalesce(name_mr,'') || ' ' ||
                          coalesce(name_hi,'') || ' ' || coalesce(brand,''))
                  ) stored,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index products_category_idx on public.products (category_id) where deleted_at is null;
create index products_search_trgm on public.products using gin (search_text extensions.gin_trgm_ops);

-- A sellable pack of a product, e.g. "Basmati Rice — 5 kg".
-- Customer-visible pricing only. Purchase price lives in inventory (staff only).
create table public.product_variants (
  id              uuid primary key default gen_random_uuid(),
  product_id      uuid not null references public.products(id) on delete cascade,
  sku             text unique,
  unit            public.unit_type not null,
  unit_size       numeric(10,3) not null check (unit_size > 0),  -- 500 (gram), 1 (litre) ...
  label           text,                                           -- optional override "Family pack"
  mrp             numeric(12,2) not null check (mrp > 0),
  selling_price   numeric(12,2) not null check (selling_price > 0),
  max_per_order   integer not null default 20 check (max_per_order between 1 and 999),
  available_qty   integer not null default 0 check (available_qty >= 0),  -- cached from inventory
  is_active       boolean not null default true,
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (selling_price <= mrp)
);
create index product_variants_product_idx on public.product_variants (product_id);

create table public.product_images (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  storage_path text not null,          -- path inside "product-images" bucket
  alt_text    text,
  sort_order  integer not null default 0,
  is_primary  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index product_images_product_idx on public.product_images (product_id, sort_order);
create unique index product_images_one_primary on public.product_images (product_id) where is_primary;

-- Stock per variant. Staff-only (contains purchase price).
create table public.inventory (
  variant_id          uuid primary key references public.product_variants(id) on delete cascade,
  quantity_on_hand    integer not null default 0 check (quantity_on_hand >= 0),
  quantity_reserved   integer not null default 0 check (quantity_reserved >= 0),
  purchase_price      numeric(12,2) check (purchase_price is null or purchase_price >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  updated_at          timestamptz not null default now(),
  check (quantity_reserved <= quantity_on_hand)
);

-- Every stock change, append-only.
create table public.inventory_movements (
  id            bigint generated always as identity primary key,
  variant_id    uuid not null references public.product_variants(id) on delete cascade,
  movement_type public.stock_movement_type not null,
  quantity      integer not null check (quantity <> 0),   -- +in / -out
  balance_after integer not null,
  unit_cost     numeric(12,2),
  order_id      uuid,                                      -- FK added after orders
  reason        text check (char_length(reason) <= 300),
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);
create index inventory_movements_variant_idx on public.inventory_movements (variant_id, created_at desc);

-- Selling / purchase price history.
create table public.price_history (
  id              bigint generated always as identity primary key,
  variant_id      uuid not null references public.product_variants(id) on delete cascade,
  mrp             numeric(12,2),
  selling_price   numeric(12,2),
  purchase_price  numeric(12,2),
  changed_by      uuid references public.profiles(id),
  changed_at      timestamptz not null default now()
);
create index price_history_variant_idx on public.price_history (variant_id, changed_at desc);

-- ---------------------------------------------------------------------
-- Customer engagement
-- ---------------------------------------------------------------------
create table public.carts (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null unique references public.customers(id) on delete cascade,
  coupon_code   extensions.citext,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.cart_items (
  id          uuid primary key default gen_random_uuid(),
  cart_id     uuid not null references public.carts(id) on delete cascade,
  variant_id  uuid not null references public.product_variants(id) on delete cascade,
  quantity    integer not null check (quantity between 1 and 999),
  added_at    timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (cart_id, variant_id)
);

create table public.wishlists (
  customer_id uuid not null references public.customers(id) on delete cascade,
  product_id  uuid not null references public.products(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (customer_id, product_id)
);

create table public.recently_viewed (
  customer_id uuid not null references public.customers(id) on delete cascade,
  product_id  uuid not null references public.products(id) on delete cascade,
  viewed_at   timestamptz not null default now(),
  primary key (customer_id, product_id)
);
create index recently_viewed_recent_idx on public.recently_viewed (customer_id, viewed_at desc);

-- ---------------------------------------------------------------------
-- Coupons
-- ---------------------------------------------------------------------
create table public.coupons (
  id               uuid primary key default gen_random_uuid(),
  code             extensions.citext not null unique check (code ~ '^[A-Za-z0-9_-]{3,30}$'),
  description      text,
  discount_type    public.discount_type not null,
  discount_value   numeric(12,2) not null check (discount_value > 0),
  max_discount     numeric(12,2) check (max_discount is null or max_discount > 0),
  min_order_amount numeric(12,2) not null default 0 check (min_order_amount >= 0),
  valid_from       timestamptz not null default now(),
  valid_until      timestamptz,
  usage_limit      integer check (usage_limit is null or usage_limit > 0),
  per_customer_limit integer not null default 1 check (per_customer_limit > 0),
  times_used       integer not null default 0,
  first_order_only boolean not null default false,
  is_active        boolean not null default true,
  created_by       uuid references public.profiles(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (discount_type <> 'percent' or discount_value <= 100),
  check (valid_until is null or valid_until > valid_from)
);

-- ---------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------
create sequence public.order_number_seq;

create table public.orders (
  id                 uuid primary key default gen_random_uuid(),
  order_number       text not null unique,
  customer_id        uuid not null references public.customers(id),
  address_id         uuid references public.addresses(id) on delete set null,
  village_id         uuid not null references public.villages(id),
  -- Snapshot so history/delivery stays correct if the address changes later
  delivery_address   jsonb not null,
  status             public.order_status not null default 'pending_payment',
  payment_status     public.payment_status not null default 'created',
  items_mrp_total    numeric(12,2) not null check (items_mrp_total >= 0),
  items_subtotal     numeric(12,2) not null check (items_subtotal >= 0),  -- at selling price
  product_discount   numeric(12,2) not null default 0 check (product_discount >= 0),
  coupon_id          uuid references public.coupons(id),
  coupon_code        text,
  coupon_discount    numeric(12,2) not null default 0 check (coupon_discount >= 0),
  delivery_charge    numeric(12,2) not null default 0 check (delivery_charge >= 0),
  total_amount       numeric(12,2) not null check (total_amount > 0),
  customer_notes     text check (char_length(customer_notes) <= 500),
  scheduled_for      timestamptz,
  rejection_reason   text check (char_length(rejection_reason) <= 500),
  cancellation_reason text check (char_length(cancellation_reason) <= 500),
  cancelled_by       uuid references public.profiles(id),
  payment_expires_at timestamptz,
  stock_committed    boolean not null default false,   -- true once stock deducted
  placed_at          timestamptz,
  accepted_at        timestamptz,
  packed_at          timestamptz,
  dispatched_at      timestamptz,
  delivered_at       timestamptz,
  cancelled_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (total_amount = items_subtotal - coupon_discount + delivery_charge)
);
create index orders_customer_idx on public.orders (customer_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at desc);
create index orders_village_idx on public.orders (village_id);
create index orders_placed_at_idx on public.orders (placed_at) where placed_at is not null;
create index orders_pending_expiry_idx on public.orders (payment_expires_at) where status = 'pending_payment';

create table public.order_items (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.orders(id) on delete cascade,
  variant_id      uuid references public.product_variants(id) on delete set null,
  product_id      uuid references public.products(id) on delete set null,
  product_name    text not null,           -- snapshot
  variant_label   text not null,           -- "5 kg"
  unit            public.unit_type not null,
  unit_size       numeric(10,3) not null,
  quantity        integer not null check (quantity > 0),
  mrp             numeric(12,2) not null,
  unit_price      numeric(12,2) not null,
  line_total      numeric(12,2) not null,
  check (line_total = unit_price * quantity)
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_variant_idx on public.order_items (variant_id);

-- Cost snapshot kept apart from order_items so customers can never read it.
create table public.order_item_costs (
  order_item_id   uuid primary key references public.order_items(id) on delete cascade,
  purchase_price  numeric(12,2)
);

alter table public.inventory_movements
  add constraint inventory_movements_order_fk foreign key (order_id) references public.orders(id) on delete set null;
create index inventory_movements_order_idx on public.inventory_movements (order_id);

create index coupons_code_lower_idx on public.coupons (lower(code::text));

create table public.coupon_redemptions (
  id           uuid primary key default gen_random_uuid(),
  coupon_id    uuid not null references public.coupons(id) on delete cascade,
  customer_id  uuid not null references public.customers(id) on delete cascade,
  order_id     uuid not null unique references public.orders(id) on delete cascade,
  amount       numeric(12,2) not null,
  created_at   timestamptz not null default now()
);
create index coupon_redemptions_coupon_customer_idx on public.coupon_redemptions (coupon_id, customer_id);

-- ---------------------------------------------------------------------
-- Payments (Razorpay)
-- ---------------------------------------------------------------------
-- One logical payment per order attempt (Razorpay "order").
create table public.payments (
  id                   uuid primary key default gen_random_uuid(),
  order_id             uuid not null references public.orders(id) on delete restrict,
  razorpay_order_id    text not null unique,
  razorpay_payment_id  text unique,          -- unique => no double capture
  amount               numeric(12,2) not null check (amount > 0),
  currency             char(3) not null default 'INR',
  status               public.payment_status not null default 'created',
  method               text,                 -- upi / gpay / phonepe...
  vpa                  text,                 -- UPI ID used
  refunded_amount      numeric(12,2) not null default 0 check (refunded_amount >= 0),
  verified_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index payments_order_idx on public.payments (order_id);
create unique index payments_one_captured_per_order on public.payments (order_id) where status = 'captured';

-- Raw, append-only log of every gateway event (webhooks, verifies, refunds).
create table public.payment_transactions (
  id                 bigint generated always as identity primary key,
  payment_id         uuid references public.payments(id) on delete set null,
  order_id           uuid references public.orders(id) on delete set null,
  event_type         text not null,           -- payment.captured, refund.processed, client_verify ...
  razorpay_event_id  text unique,             -- webhook idempotency key (x-razorpay-event-id)
  razorpay_payment_id text,
  razorpay_refund_id text,
  amount             numeric(12,2),
  status             text,
  signature_valid    boolean,
  payload            jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now()
);
create index payment_transactions_order_idx on public.payment_transactions (order_id, created_at desc);
create index payment_transactions_payment_idx on public.payment_transactions (payment_id);

-- ---------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------
create table public.invoices (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null unique references public.orders(id) on delete restrict,
  invoice_number  text not null unique,     -- SB/2026-27/000123
  financial_year  text not null,
  amount          numeric(12,2) not null,
  pdf_path        text,                     -- "invoices" bucket, filled by edge function
  issued_at       timestamptz not null default now()
);

create table public.invoice_counters (
  financial_year  text primary key,
  last_number     integer not null default 0
);

-- ---------------------------------------------------------------------
-- Delivery
-- ---------------------------------------------------------------------
create table public.delivery_assignments (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.orders(id) on delete cascade,
  delivery_boy_id  uuid not null references public.delivery_boys(id),
  assigned_by      uuid references public.profiles(id),
  is_active        boolean not null default true,
  assigned_at      timestamptz not null default now(),
  picked_up_at     timestamptz,
  delivered_at     timestamptz,
  unassigned_at    timestamptz
);
create unique index delivery_assignments_one_active on public.delivery_assignments (order_id) where is_active;
create index delivery_assignments_boy_idx on public.delivery_assignments (delivery_boy_id, is_active, assigned_at desc);

create table public.delivery_status_history (
  id           bigint generated always as identity primary key,
  order_id     uuid not null references public.orders(id) on delete cascade,
  from_status  public.order_status,
  to_status    public.order_status not null,
  note         text check (char_length(note) <= 500),
  changed_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index delivery_status_history_order_idx on public.delivery_status_history (order_id, created_at);

-- ---------------------------------------------------------------------
-- Shop timing
-- ---------------------------------------------------------------------
-- Singleton settings row (id = 1).
create table public.shop_settings (
  id                        smallint primary key default 1 check (id = 1),
  shop_name                 text not null default 'SAHYADRI BAZAR',
  support_phone             text,
  support_whatsapp          text,
  timezone                  text not null default 'Asia/Kolkata',
  min_order_amount          numeric(12,2) not null default 0 check (min_order_amount >= 0),
  payment_window_minutes    integer not null default 15 check (payment_window_minutes between 5 and 60),
  allow_scheduled_orders    boolean not null default false,
  max_schedule_days_ahead   integer not null default 2 check (max_schedule_days_ahead between 0 and 14),
  is_temporarily_closed     boolean not null default false,
  temporary_closure_until   timestamptz,
  is_emergency_closed       boolean not null default false,
  closure_message           text,
  closed_message_en         text not null default 'SAHYADRI BAZAR IS CURRENTLY CLOSED. PLEASE VISIT AGAIN DURING OPENING HOURS.',
  closed_message_mr         text not null default 'सह्याद्री बाजार सध्या बंद आहे. कृपया उघडण्याच्या वेळेत पुन्हा भेट द्या.',
  closed_message_hi         text not null default 'सह्याद्री बाज़ार अभी बंद है। कृपया खुलने के समय में फिर से आएँ।',
  gstin                     text,
  invoice_prefix            text not null default 'SB',
  updated_at                timestamptz not null default now()
);

-- One row per weekday (0 = Sunday … 6 = Saturday), Postgres DOW convention.
create table public.shop_timings (
  day_of_week  smallint primary key check (day_of_week between 0 and 6),
  is_open      boolean not null default true,     -- false => weekly holiday
  opens_at     time not null default '07:00',
  closes_at    time not null default '21:00',
  break_start  time,
  break_end    time,
  updated_at   timestamptz not null default now(),
  check (closes_at > opens_at),
  check ((break_start is null) = (break_end is null)),
  check (break_start is null or (break_start > opens_at and break_end < closes_at and break_end > break_start))
);

create table public.holidays (
  id           uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  name         text not null,
  is_closed    boolean not null default true,      -- false => special hours
  opens_at     time,
  closes_at    time,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now(),
  check (is_closed or (opens_at is not null and closes_at is not null and closes_at > opens_at))
);

-- ---------------------------------------------------------------------
-- Notifications, support, audit
-- ---------------------------------------------------------------------
-- Outbox: rows are queued by triggers, sent by the "notify" edge function.
create table public.notifications (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid references public.profiles(id) on delete cascade,
  order_id       uuid references public.orders(id) on delete cascade,
  channel        public.notification_channel not null,
  template_name  text not null,          -- WhatsApp approved template / push type
  title          text,
  body           text,
  payload        jsonb not null default '{}'::jsonb,
  status         public.notification_status not null default 'queued',
  attempts       integer not null default 0,
  provider_message_id text,
  last_error     text,
  read_at        timestamptz,            -- in-app only
  send_after     timestamptz not null default now(),
  sent_at        timestamptz,
  created_at     timestamptz not null default now()
);
create index notifications_queue_idx on public.notifications (status, send_after) where status in ('queued', 'failed');
create index notifications_profile_idx on public.notifications (profile_id, created_at desc);
create unique index notifications_dedupe on public.notifications (order_id, channel, template_name) where order_id is not null;

create table public.push_tokens (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  token       text not null unique,
  platform    text not null check (platform in ('android', 'ios', 'web')),
  created_at  timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index push_tokens_profile_idx on public.push_tokens (profile_id);

create table public.support_messages (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references public.customers(id) on delete cascade,
  order_id      uuid references public.orders(id) on delete set null,
  sender_id     uuid not null references public.profiles(id),
  is_from_staff boolean not null default false,
  body          text not null check (char_length(body) between 1 and 2000),
  attachment_path text,
  read_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index support_messages_customer_idx on public.support_messages (customer_id, created_at);
create index support_messages_unread_idx on public.support_messages (created_at) where read_at is null and not is_from_staff;

create table public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_role  public.app_role,
  action      text not null,          -- INSERT / UPDATE / DELETE / custom
  table_name  text not null,
  record_id   text,
  old_data    jsonb,
  new_data    jsonb,
  created_at  timestamptz not null default now()
);
create index audit_logs_table_record_idx on public.audit_logs (table_name, record_id);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id);

-- FK helper indexes (keep advisors happy)
create index delivery_charges_village_idx on public.delivery_charges (village_id);
create index addresses_village_idx on public.addresses (village_id);
create index cart_items_variant_idx on public.cart_items (variant_id);
create index wishlists_product_idx on public.wishlists (product_id);
create index recently_viewed_product_idx on public.recently_viewed (product_id);
create index orders_address_idx on public.orders (address_id);
create index orders_coupon_idx on public.orders (coupon_id);
create index order_items_product_idx on public.order_items (product_id);
create index support_messages_order_idx on public.support_messages (order_id);
create index notifications_order_idx on public.notifications (order_id);
