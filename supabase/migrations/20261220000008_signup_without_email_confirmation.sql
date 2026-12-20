-- Mobile-number accounts use an internal placeholder email (<digits>@m.sahyadribazar.in) so they can
-- log in with password without SMS. Keep that placeholder out of the customer's profile.
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := case
    when coalesce(new.phone, '') <> '' then '+' || ltrim(new.phone, '+')
    when coalesce(new.raw_user_meta_data ->> 'phone', '') <> '' then new.raw_user_meta_data ->> 'phone'
  end;
  v_email text := case when new.email like '%@m.sahyadribazar.in' then null else nullif(new.email, '') end;
begin
  insert into public.profiles (id, role, full_name, phone, email, avatar_path)
  values (new.id, 'customer',
          nullif(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), ''),
          v_phone, v_email, null)
  on conflict (id) do nothing;
  insert into public.customers (id, whatsapp_number) values (new.id, v_phone) on conflict (id) do nothing;
  insert into public.carts (customer_id) values (new.id) on conflict (customer_id) do nothing;
  return new;
end $$;

create or replace function private.handle_user_contact_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles
     set phone = case when coalesce(new.phone, '') <> '' then '+' || ltrim(new.phone, '+') else phone end,
         email = case when new.email like '%@m.sahyadribazar.in' then email else coalesce(nullif(new.email, ''), email) end
   where id = new.id;
  return new;
end $$;
