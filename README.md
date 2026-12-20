# SAHYADRI BAZAR

Grocery shopping and village-wise home delivery platform — Android, iOS, website and Windows admin dashboard on one Supabase backend.

**Status:** Phase 1 complete — architecture and database. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Database

Migrations in `supabase/migrations/` (apply in order):

| File | Contents |
|---|---|
| `…0001_types_and_tables.sql` | Enums, 36 tables, constraints, indexes |
| `…0002_helpers_and_triggers.sql` | Role helpers, signup trigger, stock mirror, price history, low-stock alerts, shop open/closed, audit log, notification outbox |
| `…0003_business_logic.sql` | Checkout, Razorpay confirmation, refunds, expiry, order workflow, delivery assignment, stock adjustment, roles, reorder, search, recommendations, reports |
| `…0004_row_level_security.sql` | RLS policies for every table + column guards |
| `…0005_storage_realtime_cron.sql` | Storage buckets & policies, Realtime, pg_cron job |
| `…0006_reference_data.sql` | 15 categories (mr/hi/en), shop timings, sample villages & charges |

### Apply to Supabase

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

Then make yourself the owner once, in the SQL editor (after signing up in the app):

```sql
update public.profiles set role = 'owner' where phone = '+91XXXXXXXXXX';
insert into public.staff (id, designation) select id, 'Owner' from public.profiles where phone = '+91XXXXXXXXXX';
```

### Run the tests locally

Needs PostgreSQL 15+. `supabase/tests/00_supabase_stub.sql` imitates Supabase's auth layer; `01_end_to_end.sql` walks through signup → catalogue → checkout → payment → delivery → cancellation/refund → expiry → shop closures → reports, checking access rules at each step.

```bash
supabase/tests/run.sh
```

### Main functions for the apps

| Who | Function |
|---|---|
| Anyone | `get_shop_status()`, `is_shop_open()`, `search_products()` |
| Customer | `add_to_cart()`, `preview_checkout()`, `place_order()`, `reorder()`, `track_product_view()`, `get_frequently_purchased()`, `get_recommended_products()`, `update_order_status(…'cancelled')` |
| Staff | `update_order_status()`, `assign_delivery_boy()`, `adjust_stock()`, `admin_dashboard_stats()`, `inventory_report()` |
| Owner/manager | `sales_report()`, `set_delivery_charge()`, `set_user_role()` (owner) |
| Delivery | `update_order_status(…'out_for_delivery' / 'delivered')` |
| Edge Functions only | `register_razorpay_order()`, `confirm_payment()`, `record_payment_failure()`, `record_refund()`, `expire_pending_orders()` |

Errors come back as `message = <CODE>` (e.g. `SHOP_CLOSED`, `CHECKOUT_BLOCKED`, `INSUFFICIENT_STOCK`), `hint` = readable text, `details` = JSON.
