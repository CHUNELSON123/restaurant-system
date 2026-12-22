-- Allow Kitchen Staff to load meal photos only for items already released
-- to their restaurant's kitchen queue. This does not grant menu management or
-- general menu browsing permissions to Kitchen Staff.

drop policy if exists "Kitchen staff view menu photos for released order items"
  on public.menu_items;

create policy "Kitchen staff view menu photos for released order items"
  on public.menu_items
  for select
  to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'kitchen_staff'))
    and exists (
      select 1
        from public.order_items oi
       where oi.menu_item_id = menu_items.id
         and oi.restaurant_id = menu_items.restaurant_id
         and oi.is_paid
         and oi.kitchen_status in ('submitted', 'preparing', 'ready', 'issue_reported')
    )
  );
