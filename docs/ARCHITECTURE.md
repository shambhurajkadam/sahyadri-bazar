# SAHYADRI BAZAR — System Architecture (Phase 1)

Grocery shopping and village-wise home delivery. Online payment only (UPI via Razorpay), no Cash on Delivery.

---

## 1. Apps and who uses them

| App | Users | Technology | Distribution |
|---|---|---|---|
| **Customer app** | Customers | Expo (React Native) + TypeScript | Google Play, Apple App Store |
| **Customer website** | Customers | Next.js 15 (App Router) | Vercel, own domain |
| **Admin dashboard** | Owner, manager, shop staff | Next.js 15, installable PWA | Opens in Edge/Chrome on Windows, "Install app" puts it on the desktop/taskbar |
| **Delivery app** | Delivery boys | Expo (React Native), separate small app | Play Store (or direct APK), App Store |
| **Backend** | — | Supabase: Postgres, Auth, Storage, Realtime, Edge Functions, pg_cron | Supabase cloud, Mumbai region (`ap-south-1`) |

All four front-ends talk to **one** Supabase project, so an order placed on the phone appears on the Windows dashboard within a second (Realtime), and a stock change in the dashboard updates every customer's screen.

Why a separate delivery app instead of a screen in the customer app: smaller and simpler for delivery staff, no shop browsing in it, and it can't be mistaken for the customer listing on the stores.

### Monorepo layout

```
sahyadri-bazar/
├─ apps/
│  ├─ customer-mobile/     Expo — Android + iOS
│  ├─ delivery-mobile/     Expo — Android + iOS
│  ├─ web/                 Next.js — customer website
│  └─ admin/               Next.js — owner dashboard (PWA)
├─ packages/
│  ├─ shared/              generated DB types, Supabase client, API wrappers, validation (zod)
│  ├─ i18n/                mr / hi / en strings
│  └─ ui-tokens/           colours, type scale, spacing (one design system)
├─ supabase/
│  ├─ migrations/          ← built in Phase 1 (this delivery)
│  ├─ functions/           Edge Functions (Phase 2–3)
│  └─ tests/               local SQL tests
└─ docs/
```

Tooling: pnpm workspaces + Turborepo, TypeScript strict, ESLint, Prettier, GitHub Actions for CI.

---

## 2. Data model

36 tables in `public`, all with Row Level Security on (57 policies).

| Area | Tables |
|---|---|
| People | `profiles` (role lives here), `customers`, `staff`, `delivery_boys`, `push_tokens` |
| Delivery area | `villages`, `delivery_charges` (history kept; one current row per village), `addresses` |
| Catalogue | `categories`, `products`, `product_variants` (each pack size: 500 g, 1 kg, 5 kg …), `product_images` |
| Stock | `inventory` (on hand, reserved, purchase price, low-stock threshold), `inventory_movements`, `price_history` |
| Shopping | `carts`, `cart_items`, `wishlists`, `recently_viewed`, `coupons`, `coupon_redemptions` |
| Orders | `orders` (address snapshot), `order_items` (price snapshot), `order_item_costs` (purchase-price snapshot, owner only) |
| Payments | `payments` (one per Razorpay order), `payment_transactions` (every gateway event, append-only) |
| Billing | `invoices`, `invoice_counters` (per financial year) |
| Delivery | `delivery_assignments`, `delivery_status_history` |
| Shop timing | `shop_settings` (single row), `shop_timings` (per weekday), `holidays` |
| Comms & audit | `notifications` (outbox for WhatsApp / push / in-app), `support_messages`, `audit_logs` |

Design decisions:

- **Products vs variants.** "Basmati Rice" is a product; "Basmati Rice 1 kg" and "5 kg" are variants with their own price, MRP, stock and unit (gram, kilogram, millilitre, litre, packet, piece, box, bottle). That is how customers "select different quantities".
- **Purchase price is never visible to customers.** It lives in `inventory` and `order_item_costs`, which only staff/owner can read. Customers see a mirrored `available_qty` on the variant.
- **Orders keep snapshots** of the address, product names and prices, so editing a product or address later never changes an old order or invoice.
- **Soft delete** for villages and products, so old orders stay valid.
- **Money** is `numeric(12,2)` in rupees; Razorpay amounts are converted to paise only in the Edge Function.

---

## 3. Order and payment flow

```
Customer app                Supabase (Postgres)                 Edge Functions            Razorpay
────────────                ───────────────────                 ──────────────            ────────
preview_checkout() ───────▶ prices cart, delivery charge,
                            coupon, min order, shop open
place_order() ────────────▶ creates order (pending_payment),
                            RESERVES stock, 15-min window
create-payment ───────────────────────────────────────────────▶ creates Razorpay order ─▶ order_xxx
                            register_razorpay_order() ◀──────── (amount re-checked)
Razorpay Checkout (UPI: GPay / PhonePe / Paytm / any UPI app) ─────────────────────────────▶ pay
verify-payment ───────────────────────────────────────────────▶ checks HMAC signature
                            confirm_payment() ◀──────────────── with KEY SECRET
                            • stock: reserved → deducted
                            • order → placed, invoice number
                            • coupon used, cart emptied
                            • WhatsApp/push queued
                                                    razorpay-webhook ◀───────── payment.captured
                            confirm_payment() ◀──── checks webhook signature
                            (idempotent: "already_confirmed")
```

Guarantees built into the database functions:

- **Never trust the app.** Totals are recalculated on the server; `confirm_payment` is only callable with the service-role key held by Edge Functions.
- **Both paths, one result.** The app's verify call and the webhook can arrive in any order, any number of times. Each Razorpay event id is stored once; a payment id is unique; an order can have only one captured payment.
- **Duplicate payments** (a second successful UPI payment for an already-paid order) are recorded and returned as `action: refund` so the Edge Function refunds them automatically.
- **Abandoned checkouts**: pg_cron runs `expire_pending_orders()` every minute and releases reserved stock. If a payment still arrives after expiry and stock is available, the order goes through; otherwise it is refunded.
- **No COD.** There is no code path that creates a paid order without a verified payment.
- Razorpay Checkout is configured with `method: { upi: true, card: false, netbanking: false, wallet: false, emi: false, paylater: false }` so only UPI apps are offered.

### Order statuses

```
pending_payment ─▶ placed ─▶ accepted ─▶ preparing ─▶ packed ─▶ out_for_delivery ─▶ delivered
       │             │          │            │           │
       ▼             ▼          ▼            ▼           ▼
 expired /       rejected (reason) / cancelled (reason) → stock restored, refund_pending
 cancelled
```

Who can do what is enforced in `update_order_status()`:

| Change | Staff/owner | Delivery boy (assigned only) | Customer |
|---|---|---|---|
| placed → accepted / rejected | ✓ | | |
| accepted → preparing → packed | ✓ | | |
| packed → out_for_delivery (needs an assigned boy) | ✓ | ✓ | |
| out_for_delivery → delivered | ✓ | ✓ | |
| cancel before dispatch (reason required) | ✓ | | only before the shop accepts |

---

## 4. Inventory

- `place_order` **reserves** stock (row-locked, so two customers can't buy the last packet).
- Verified payment **deducts** it and writes a `sale` movement.
- Rejection / cancellation of a paid order **restores** it (`cancellation` movement) and flags a refund.
- Manual changes go only through `adjust_stock()` (purchase, adjustment, damage, return) — direct edits to quantities are blocked.
- When available stock drops to the low-stock threshold or to zero, owner and managers get an in-app alert.
- `price_history` records every change to MRP, selling price and purchase price.
- Reports: `inventory_report()` (stock value at cost and at sale price), `sales_report(from, to)` (revenue, delivery income, coupon cost, gross profit by day), `admin_dashboard_stats()`.

---

## 5. Villages and delivery charges

- Owner adds, renames, activates/deactivates or removes villages and sets estimated delivery time.
- `set_delivery_charge(village, charge, free_above)` closes the old rate and starts a new one, keeping history.
- Customers only see active villages. Checkout is blocked if the address's village has been switched off.
- Sample data loaded: Girvi ₹20, Phaltan ₹30, Lonand ₹40, Baramati ₹50, free delivery above ₹999. Change these in the dashboard.

---

## 6. Shop timing

`is_shop_open()` checks, in this order: emergency closure → temporary closure (optionally "until" a time) → special holiday (closed, or special hours) → weekday timing (open/closed, opening, closing, optional lunch break). Times use Asia/Kolkata.

`get_shop_status()` gives the apps everything for the banner, including the closed message in Marathi, Hindi and English:

> SAHYADRI BAZAR IS CURRENTLY CLOSED. PLEASE VISIT AGAIN DURING OPENING HOURS.

When `allow_scheduled_orders` is on, customers can still place an order while closed by picking a delivery time that falls inside opening hours (up to `max_schedule_days_ahead`).

Defaults loaded: Mon–Sat 7:00 am–9:00 pm, Sunday 8:00 am–1:00 pm, minimum order ₹199. All editable.

---

## 7. Notifications (WhatsApp, push, in-app)

Database triggers write to the `notifications` outbox; an Edge Function (`notify`, run by pg_cron every minute) sends them and records the result. Sending never slows down or breaks an order.

| Event | WhatsApp template | Push | In-app |
|---|---|---|---|
| Payment verified | `order_placed`, `payment_successful` | ✓ | ✓ |
| Accepted / packed / dispatched / delivered | `order_accepted`, `order_packed`, `order_dispatched`, `order_delivered` | ✓ | ✓ |
| Rejected / cancelled | `order_rejected`, `order_cancelled` | ✓ | ✓ |
| Invoice issued | `invoice_pdf` (document message with the PDF) | | |
| New paid order | | owner/staff | owner/staff |
| Delivery assigned | | delivery boy | delivery boy |
| Low / out of stock | | | owner/manager |

WhatsApp messages go only to customers with `whatsapp_opt_in` and a number. Each template must be approved in Meta Business Manager in Marathi, Hindi and English before going live.

---

## 8. Security

**Roles:** `customer`, `delivery`, `staff`, `manager`, `owner` (in `profiles.role`; only the owner can change roles, and nobody can change their own).

| Data | anon | customer | delivery | staff | manager | owner |
|---|---|---|---|---|---|---|
| Catalogue, villages, timings | read | read | read | read | write | write |
| Own profile, addresses, cart, wishlist | | own | own profile | | | |
| Orders | | own | assigned only | all | all | all |
| Customer details | | own | via assigned order only | read | read | read |
| Stock quantities | | | | read, adjust via function | + thresholds, cost | same |
| Purchase prices, profit, payment logs | | | | | read | read |
| Coupons | | apply by code | | read | write | write |
| Audit log | | | | | | read |

Other measures:

- RLS on every table; helper functions live in a `private` schema the API doesn't expose.
- Orders, payments, invoices, stock movements and audit logs cannot be inserted or edited by any app user — table privileges are revoked, not just policies.
- Every function is `security definer` with an empty `search_path`; execute rights are revoked by default and granted per role.
- Payment functions are callable **only** with the service-role key, which lives only in Edge Function secrets.
- Secrets (Razorpay key secret, webhook secret, WhatsApp token, FCM service account, service-role key) are stored with `supabase secrets set`. The apps only ever get the Supabase URL, the publishable (anon) key and the Razorpay **key id**.
- Audit trigger on products, prices, stock, villages, coupons, orders, payments, settings, roles.
- Input validation twice: zod schemas in the apps, CHECK constraints in the database (phone format, lengths, price ≤ MRP, non-negative stock …).
- **Backups:** Supabase Pro plan gives daily backups; add Point-in-Time Recovery for minute-level restore. Also a nightly GitHub Action runs `pg_dump` to a separate private bucket kept 30 days. Test a restore once a quarter.

---

## 9. Login

- **Mobile number + OTP**: Supabase Phone Auth. Needs an SMS provider connected in Supabase (Twilio, MessageBird, Vonage or Textlocal). For India, DLT registration of the sender ID and OTP template is required by TRAI.
- **Google (Gmail) login**: Supabase Google provider; needs OAuth client IDs for web, Android and iOS.
- Owner, staff and delivery accounts are created by the owner from the dashboard (`admin-create-user` Edge Function + `set_user_role`). The very first owner is set once in the Supabase SQL editor.

---

## 10. Edge Functions (next phases)

| Function | Does |
|---|---|
| `create-payment` | Creates the Razorpay order for a `pending_payment` order, calls `register_razorpay_order` |
| `verify-payment` | Checks the Checkout signature, calls `confirm_payment` |
| `razorpay-webhook` | Checks `X-Razorpay-Signature`, handles `payment.captured`, `payment.failed`, `refund.processed` |
| `process-refunds` | Refunds orders in `refund_pending` and duplicate payments |
| `notify` | Drains the outbox: WhatsApp Cloud API, Firebase Cloud Messaging |
| `generate-invoice` | Renders the invoice PDF into the `invoices` bucket |
| `admin-create-user` | Owner-only: creates staff / delivery logins |

---

## 11. Languages and design

- Marathi (default), Hindi, English. Every catalogue table has `name_en / name_mr / name_hi`; UI strings in `packages/i18n`. Customer's choice stored in `profiles.preferred_lang` and used for WhatsApp templates.
- Design tokens: deep forest green `#0F3D2E`, gold `#C9A227`, cream `#FAF6EC`, white, ink `#1B1B1B`. Devanagari-capable fonts (Mukta or Noto Sans Devanagari for body, a serif display face for headings). One token package shared by all four apps.

---

## 12. What the owner needs to set up

| Item | Needed for | Notes |
|---|---|---|
| Supabase project (Pro plan recommended) | Everything | Pro adds daily backups and no auto-pause |
| Razorpay account, KYC done | Payments | Business PAN, bank account, GST if registered |
| SMS provider + DLT registration | OTP login | |
| Google Cloud project | Gmail login, Google Maps | Maps API key restricted to app IDs/domains |
| Meta Business + WhatsApp Business Cloud API | WhatsApp messages | Verified business, dedicated phone number, approved templates; Meta charges per conversation |
| Firebase project | Push notifications | |
| Google Play developer account | Android release | one-time fee |
| Apple Developer Program | iOS release | yearly fee; needs a Mac or EAS cloud builds |
| Domain name | Website | |

Check each provider's current pricing before launch.

---

## 13. Phases

1. **Architecture + database** ✅ — this delivery: schema, RLS, business functions, storage buckets, Realtime, cron, reference data, 69 automated checks.
2. **Customer app + website** — login, catalogue, search, cart, checkout, Razorpay, orders, invoices, support, 3 languages.
3. **Admin dashboard** — overview, products & images, stock, orders board (live), villages, coupons, timings, staff, reports.
4. **Delivery app** — assigned orders, call, Google Maps navigation, picked up / delivered, history.
5. **Integrations** — WhatsApp templates, FCM, invoice PDF, refunds.
6. **Hardening & launch** — load test, security review, backups drill, store listings.
