-- Align role permissions with the agreed MVP responsibilities.
-- Waiters operate orders and confirm payments; Owners oversee and cancel paid
-- orders; Kitchen Staff update released meal statuses only.

alter table public.menu_items
  add column if not exists is_active boolean not null default true,
  add column if not exists image_url text;

alter table public.menu_items
  drop constraint if exists menu_items_image_url_check;

alter table public.menu_items
  add constraint menu_items_image_url_check
  check (image_url is null or image_url ~* '^https?://');

create index if not exists menu_items_waiter_catalog_idx
  on public.menu_items (restaurant_id, category, name)
  where is_active = true and is_available = true;

-- Customers do not have accounts or direct database access. The guest menu is
-- an in-session selection mode inside the authenticated Waiter's order screen.
-- Only the Waiter finalizes that selection into an Order.

-- The Owner may see every menu item for maintenance. Waiters see only items
-- that are both active and currently available.
drop policy if exists "Employees view menu" on public.menu_items;
create policy "Owners manage view, waiters see active available menu"
  on public.menu_items for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (
        (select public.has_role((select auth.uid()), 'waiter'))
        and is_active
        and is_available
      )
    )
  );

-- Only Waiters create orders. Owners have read access, not order-entry access.
drop policy if exists "Owners and waiters create orders" on public.orders;
drop policy if exists "Waiters create orders" on public.orders;
create policy "Waiters create orders"
  on public.orders for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and created_by = (select auth.uid())
    and status = 'draft'
    and (select public.has_role((select auth.uid()), 'waiter'))
  );

-- Split order updates by role. Waiters operate active orders; Owners may only
-- update an open order to Cancelled. The trigger below validates all columns.
drop policy if exists "Staff update orders they can access" on public.orders;
drop policy if exists "Staff update orders in their permitted workflow" on public.orders;
drop policy if exists "Owners and waiters update order headers" on public.orders;
create policy "Waiters operate their restaurant orders"
  on public.orders for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'waiter'))
    and status not in ('served', 'cancelled')
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'waiter'))
  );

create policy "Owners cancel paid or partially paid orders"
  on public.orders for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'owner'))
    and payment_status <> 'unpaid'
    and status not in ('served', 'cancelled')
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'owner'))
    and status = 'cancelled'
    and length(btrim(coalesce(cancellation_reason, ''))) > 0
    and cancelled_by = (select auth.uid())
  );

-- Waiters alone add, edit and remove order items. Kitchen Staff retain only
-- their restricted status-update permission. Owners have read-only item access.
drop policy if exists "Owners and waiters add items" on public.order_items;
drop policy if exists "Owners and waiters update items" on public.order_items;
drop policy if exists "Owners and waiters remove items" on public.order_items;
drop policy if exists "Staff update permitted order items" on public.order_items;

create policy "Waiters add order items"
  on public.order_items for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'waiter'))
  );

create policy "Waiters and kitchen update permitted order items"
  on public.order_items for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and is_paid
        and kitchen_status in ('submitted', 'preparing', 'ready', 'issue_reported')
      )
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and is_paid
        and kitchen_status in ('preparing', 'ready', 'issue_reported')
      )
    )
  );

create policy "Waiters remove order items"
  on public.order_items for delete to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (select public.has_role((select auth.uid()), 'waiter'))
  );

-- Owners read the ledger and manage refunds. Waiters record the payments they
-- have actually received; the Payments page itself is reserved for Owners.
drop policy if exists "Owners and waiters record payments" on public.payments;
drop policy if exists "Owners and waiters record payments for awaiting orders" on public.payments;
drop policy if exists "Owners and waiters record valid order payments" on public.payments;
create policy "Waiters record valid order payments"
  on public.payments for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and recorded_by = (select auth.uid())
    and (select public.has_role((select auth.uid()), 'waiter'))
    and exists (
      select 1
        from public.orders o
       where o.id = payments.order_id
         and o.restaurant_id = payments.restaurant_id
         and (
           (payments.order_change_id is null and o.status = 'awaiting_payment')
           or (
             payments.order_change_id is not null
             and o.status in ('submitted', 'preparing', 'ready')
             and exists (
               select 1
                 from public.order_changes c
                where c.id = payments.order_change_id
                  and c.order_id = o.id
                  and c.restaurant_id = o.restaurant_id
                  and c.change_type = 'item_added'
             )
           )
         )
    )
  );

-- Defense in depth: RLS is the primary gate, these triggers prevent role
-- mistakes from being reintroduced by a future UI or direct authenticated API.
create or replace function public.guard_waiter_order_creation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if not public.has_role(auth.uid(), 'waiter') then
    raise exception 'Only Waiters can create orders';
  end if;

  if new.restaurant_id <> (select public.current_restaurant_id())
     or new.created_by <> auth.uid() then
    raise exception 'Order must belong to the signed-in Waiter and their restaurant';
  end if;

  return new;
end
$$;

drop trigger if exists orders_00_waiter_creation_guard on public.orders;
create trigger orders_00_waiter_creation_guard
before insert on public.orders
for each row execute function public.guard_waiter_order_creation();

create or replace function public.guard_order_role_updates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _is_owner boolean;
  _is_waiter boolean;
begin
  -- Internal payment, cancellation and audit triggers must complete their
  -- system-managed updates without being mistaken for direct staff actions.
  if _uid is null or pg_trigger_depth() > 1 then
    return new;
  end if;

  _is_owner := public.has_role(_uid, 'owner');
  _is_waiter := public.has_role(_uid, 'waiter');

  if _is_owner then
    if old.payment_status = 'unpaid'
       or old.status in ('served', 'cancelled')
       or new.status <> 'cancelled'
       or length(btrim(coalesce(new.cancellation_reason, ''))) = 0 then
      raise exception 'Owners can only cancel an order that has received payment';
    end if;

    if (to_jsonb(new) - array['status', 'cancellation_reason', 'cancelled_at', 'cancelled_by', 'updated_at'])
       is distinct from
       (to_jsonb(old) - array['status', 'cancellation_reason', 'cancelled_at', 'cancelled_by', 'updated_at']) then
      raise exception 'Owners cannot edit order details; use the Waiter workflow';
    end if;

    return new;
  end if;

  if _is_waiter then
    if old.status in ('served', 'cancelled') then
      raise exception 'Served or cancelled orders cannot be modified';
    end if;

    if new.status is distinct from old.status
       and not (
         (old.status = 'draft' and new.status = 'awaiting_payment')
         or (new.status = 'cancelled' and old.payment_status = 'unpaid')
       ) then
      raise exception 'Waiters can only send drafts for payment or cancel unpaid orders';
    end if;

    if (to_jsonb(new) - array['status', 'dining_table_id', 'notes', 'cancellation_reason', 'cancelled_at', 'cancelled_by', 'updated_at'])
       is distinct from
       (to_jsonb(old) - array['status', 'dining_table_id', 'notes', 'cancellation_reason', 'cancelled_at', 'cancelled_by', 'updated_at']) then
      raise exception 'Order totals, payment details and ownership are system-managed';
    end if;

    if new.status = 'cancelled' and length(btrim(coalesce(new.cancellation_reason, ''))) = 0 then
      raise exception 'A cancellation reason is required';
    end if;

    return new;
  end if;

  raise exception 'This role cannot update orders';
end
$$;

drop trigger if exists orders_role_updates_guard on public.orders;
create trigger orders_role_updates_guard
before update on public.orders
for each row execute function public.guard_order_role_updates();

create or replace function public.guard_order_item_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  if public.has_role(auth.uid(), 'owner') then
    raise exception 'Owners review orders but do not edit order items';
  end if;

  if public.has_role(auth.uid(), 'kitchen_staff') and tg_op <> 'UPDATE' then
    raise exception 'Kitchen Staff cannot add or delete order items';
  end if;

  if not public.has_role(auth.uid(), 'waiter')
     and not public.has_role(auth.uid(), 'kitchen_staff') then
    raise exception 'This role cannot modify order items';
  end if;

  if tg_op = 'DELETE' then return old; else return new; end if;
end
$$;

drop trigger if exists order_items_role_guard on public.order_items;
create trigger order_items_role_guard
before insert or update or delete on public.order_items
for each row execute function public.guard_order_item_role();

-- Keep the menu rule honest even if a client bypasses the menu screen filter.
create or replace function public.guard_active_available_menu_selection()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _is_active boolean;
  _is_available boolean;
begin
  if tg_op <> 'INSERT' or auth.uid() is null or pg_trigger_depth() > 1 then
    return new;
  end if;

  select mi.is_active, mi.is_available
    into _is_active, _is_available
    from public.menu_items mi
    join public.orders o
      on o.restaurant_id = mi.restaurant_id
   where mi.id = new.menu_item_id
     and o.id = new.order_id;

  if not found or not coalesce(_is_active, false) or not coalesce(_is_available, false) then
    raise exception 'This meal is inactive or unavailable and cannot be ordered';
  end if;

  return new;
end
$$;

drop trigger if exists order_items_active_menu_guard on public.order_items;
create trigger order_items_active_menu_guard
before insert on public.order_items
for each row execute function public.guard_active_available_menu_selection();

create or replace function public.guard_waiter_payment_confirmation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.has_role(auth.uid(), 'waiter') then
    raise exception 'Only Waiters can confirm customer payments';
  end if;

  if auth.uid() is not null and new.recorded_by <> auth.uid() then
    raise exception 'The payment must be attributed to the signed-in Waiter';
  end if;

  return new;
end
$$;

drop trigger if exists payments_00_waiter_confirmation_guard on public.payments;
create trigger payments_00_waiter_confirmation_guard
before insert on public.payments
for each row execute function public.guard_waiter_payment_confirmation();

revoke execute on function public.guard_waiter_order_creation() from public, anon, authenticated;
revoke execute on function public.guard_order_role_updates() from public, anon, authenticated;
revoke execute on function public.guard_order_item_role() from public, anon, authenticated;
revoke execute on function public.guard_active_available_menu_selection() from public, anon, authenticated;
revoke execute on function public.guard_waiter_payment_confirmation() from public, anon, authenticated;
