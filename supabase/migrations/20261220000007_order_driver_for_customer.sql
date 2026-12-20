-- Lets a customer see who is delivering their order (name, phone, vehicle) without opening staff tables.
create or replace function public.get_order_driver(p_order_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('name', p.full_name, 'phone', p.phone, 'vehicle', d.vehicle_number)
    from public.delivery_assignments a
    join public.delivery_boys d on d.id = a.delivery_boy_id
    join public.profiles p on p.id = d.id
    join public.orders o on o.id = a.order_id
   where a.order_id = p_order_id and a.is_active
     and o.status = 'out_for_delivery'
     and (o.customer_id = auth.uid() or private.is_staff())
   limit 1
$$;
revoke execute on function public.get_order_driver(uuid) from public, anon;
grant execute on function public.get_order_driver(uuid) to authenticated;
