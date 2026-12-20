-- =====================================================================
-- SAHYADRI BAZAR — Migration 5: Storage buckets, Realtime, scheduled jobs
-- (Supabase-specific objects; each block is skipped if the feature is
--  not present, so the file is safe to run anywhere.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Storage buckets
--   product-images  public read, owner/manager upload
--   avatars         public read, each user writes only <uid>/...
--   invoices        private; customer reads <customer_id>/..., staff all
--   support         private; customer reads/writes <customer_id>/...
-- ---------------------------------------------------------------------
do $storage$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema not found — skipping buckets';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
    ('product-images', 'product-images', true,  5242880, array['image/jpeg','image/png','image/webp']),
    ('avatars',        'avatars',        true,  2097152, array['image/jpeg','image/png','image/webp']),
    ('invoices',       'invoices',       false, 5242880, array['application/pdf']),
    ('support',        'support',        false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf'])
  on conflict (id) do update set public = excluded.public,
    file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  -- product images
  execute $p$create policy "product images admin insert" on storage.objects for insert to authenticated
    with check (bucket_id = 'product-images' and (select private.is_admin()))$p$;
  execute $p$create policy "product images admin update" on storage.objects for update to authenticated
    using (bucket_id = 'product-images' and (select private.is_admin()))$p$;
  execute $p$create policy "product images admin delete" on storage.objects for delete to authenticated
    using (bucket_id = 'product-images' and (select private.is_admin()))$p$;

  -- avatars: folder = user id
  execute $p$create policy "avatars own insert" on storage.objects for insert to authenticated
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  execute $p$create policy "avatars own update" on storage.objects for update to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  execute $p$create policy "avatars own delete" on storage.objects for delete to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;

  -- invoices: written only by edge function (service role); read own or staff
  execute $p$create policy "invoices read own or staff" on storage.objects for select to authenticated
    using (bucket_id = 'invoices' and ((storage.foldername(name))[1] = (select auth.uid())::text
                                       or (select private.is_staff())))$p$;

  -- support attachments
  execute $p$create policy "support read own or staff" on storage.objects for select to authenticated
    using (bucket_id = 'support' and ((storage.foldername(name))[1] = (select auth.uid())::text
                                      or (select private.is_staff())))$p$;
  execute $p$create policy "support upload own or staff" on storage.objects for insert to authenticated
    with check (bucket_id = 'support' and ((storage.foldername(name))[1] = (select auth.uid())::text
                                           or (select private.is_staff())))$p$;
end
$storage$;

-- ---------------------------------------------------------------------
-- Realtime: live order board, delivery app, in-app notifications,
-- support chat, shop open/close banner, stock badges.
-- ---------------------------------------------------------------------
do $rt$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication not found — skipping';
    return;
  end if;
  foreach t in array array['orders','delivery_assignments','delivery_status_history','notifications',
                           'support_messages','shop_settings','product_variants'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$rt$;

-- ---------------------------------------------------------------------
-- pg_cron: release stock held by unpaid checkouts every minute.
-- (Enable the pg_cron extension in Dashboard → Database → Extensions.)
-- ---------------------------------------------------------------------
do $cron$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
    exception when others then
      raise notice 'pg_cron not available — schedule expire_pending_orders() another way';
      return;
    end;
  end if;
  perform cron.schedule('expire-pending-orders', '* * * * *', 'select public.expire_pending_orders()');
end
$cron$;
