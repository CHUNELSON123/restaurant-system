-- Make role checks useful to the caller only for their own role, or to an
-- active owner checking staff in the same restaurant. This retains the form of
-- the function used by RLS and the server-side staff creation check.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.user_roles target_role
      join public.profiles target_profile on target_profile.id = target_role.user_id
     where target_role.user_id = _user_id
       and target_role.role = _role
       and (
         _user_id = (select auth.uid())
         or exists (
           select 1
             from public.user_roles caller_role
             join public.profiles caller_profile on caller_profile.id = caller_role.user_id
            where caller_role.user_id = (select auth.uid())
              and caller_role.role = 'owner'
              and caller_profile.is_active
              and caller_profile.restaurant_id = target_profile.restaurant_id
         )
       )
  )
$$;

-- Enforce the business state machine for direct authenticated updates.
-- Payment-triggered changes are handled below in recompute_order_payment_status;
-- other nested status changes are rejected.
create or replace function public.orders_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _is_owner boolean;
  _is_waiter boolean;
  _is_kitchen_staff boolean;
begin
  if tg_op = 'INSERT' then
    new.total_amount := 0;
    new.payment_status := 'unpaid';
    if _uid is not null then
      new.status := 'draft';
      new.created_by := _uid;
      new.submitted_at := null;
      new.cancelled_at := null;
      new.cancelled_by := null;
    end if;
    return new;
  end if;

  if _uid is null then
    return new;
  end if;

  if pg_trigger_depth() > 1 then
    if new.status is distinct from old.status
       and not (
         old.status = 'awaiting_payment'
         and new.status = 'submitted'
         and new.payment_status = 'paid'
       ) then
      raise exception 'Nested updates cannot change the order status';
    end if;
    return new;
  end if;

  if new.restaurant_id <> old.restaurant_id
     or new.created_by <> old.created_by
     or new.created_at <> old.created_at
     or new.total_amount <> old.total_amount
     or new.payment_status <> old.payment_status
     or new.submitted_at is distinct from old.submitted_at
     or new.cancelled_at is distinct from old.cancelled_at
     or new.cancelled_by is distinct from old.cancelled_by then
    raise exception 'These order fields are managed by the system and cannot be edited';
  end if;

  _is_owner := public.has_role(_uid, 'owner');
  _is_waiter := public.has_role(_uid, 'waiter');
  _is_kitchen_staff := public.has_role(_uid, 'kitchen_staff');

  if _is_kitchen_staff
     and not _is_owner
     and (to_jsonb(new) - 'status' - 'updated_at')
         <> (to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'Kitchen staff can only change the order status';
  end if;

  if new.status is distinct from old.status then
    if old.status in ('cancelled', 'served') then
      raise exception 'Cancelled or served orders cannot be reopened or changed';
    end if;

    if new.status = 'cancelled' then
      if not (_is_owner or _is_waiter) then
        raise exception 'Only an owner or waiter can cancel an order';
      end if;
      if old.payment_status <> 'unpaid' and not _is_owner then
        raise exception 'Only an owner can cancel an order with payments';
      end if;
      new.cancelled_at := now();
      new.cancelled_by := _uid;
    elsif _is_kitchen_staff and not _is_owner then
      if not (
        (old.status = 'submitted' and new.status = 'preparing')
        or (old.status = 'preparing' and new.status = 'ready')
      ) then
        raise exception 'Kitchen staff can only move submitted orders to preparing and preparing orders to ready';
      end if;
    elsif _is_waiter and not _is_owner then
      if not (
        (old.status = 'draft' and new.status = 'awaiting_payment')
        or (old.status = 'ready' and new.status = 'served')
      ) then
        raise exception 'Waiters can only move draft orders to awaiting payment and ready orders to served';
      end if;
    elsif not _is_owner then
      raise exception 'This role cannot change the order status';
    elsif not (
      (old.status = 'draft' and new.status = 'awaiting_payment')
      or (old.status = 'awaiting_payment' and new.status = 'submitted' and old.payment_status = 'paid')
      or (old.status = 'submitted' and new.status = 'preparing')
      or (old.status = 'preparing' and new.status = 'ready')
      or (old.status = 'ready' and new.status = 'served')
    ) then
      raise exception 'Invalid order status transition';
    end if;

    if new.status = 'submitted' then
      if old.status <> 'awaiting_payment' or old.payment_status <> 'paid' then
        raise exception 'An order can be submitted only after payment is confirmed';
      end if;
      new.submitted_at := now();
    end if;
  end if;

  return new;
end
$$;

-- Recompute payment state and automatically submit a fully-paid order that is
-- waiting for payment. The orders triggers also record the status transition.
create or replace function public.recompute_order_payment_status(_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _paid bigint;
  _refunded bigint;
begin
  select coalesce(sum(amount), 0) into _paid
    from public.payments
   where order_id = _order_id;

  select coalesce(sum(amount), 0) into _refunded
    from public.refunds
   where order_id = _order_id;

  update public.orders
     set payment_status = (case
       when _paid = 0 then 'unpaid'
       when _refunded >= _paid then 'refunded'
       when _paid - _refunded >= total_amount then 'paid'
       else 'partially_paid'
     end)::public.payment_status,
     status = case
       when status = 'awaiting_payment'
        and total_amount > 0
        and _paid - _refunded >= total_amount
       then 'submitted'::public.order_status
       else status
     end,
     submitted_at = case
       when status = 'awaiting_payment'
        and total_amount > 0
        and _paid - _refunded >= total_amount
       then coalesce(submitted_at, now())
       else submitted_at
     end
   where id = _order_id;
end
$$;

-- Lock the order while accepting a payment, reject payments before it enters
-- the payment stage, and prevent concurrent or excessive payment confirmations.
create or replace function public.payments_prepare()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _order public.orders%rowtype;
  _paid bigint;
  _refunded bigint;
begin
  select * into _order
    from public.orders
   where id = new.order_id
     and restaurant_id = new.restaurant_id
   for update;

  if not found then
    raise exception 'Order not found in this restaurant';
  end if;
  if _order.status <> 'awaiting_payment' then
    raise exception 'Payments can only be recorded for orders awaiting payment';
  end if;
  if _order.total_amount <= 0 then
    raise exception 'An order must have items before payment';
  end if;

  select coalesce(sum(amount), 0) into _paid
    from public.payments
   where order_id = new.order_id;
  select coalesce(sum(amount), 0) into _refunded
    from public.refunds
   where order_id = new.order_id;

  if _paid - _refunded + new.amount > _order.total_amount then
    raise exception 'Payment exceeds the remaining order balance';
  end if;

  if auth.uid() is not null then
    new.recorded_by := auth.uid();
  end if;
  return new;
end
$$;

-- Kitchen staff can see only paid orders that have entered the active kitchen
-- workflow. Owner/waiter branches retain the existing tenant-scoped access.
drop policy if exists "Owners and waiters view orders, kitchen views submitted orders"
  on public.orders;
create policy "Owners and waiters view orders, kitchen views paid submitted orders"
  on public.orders for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and payment_status = 'paid'
        and submitted_at is not null
        and status in ('submitted', 'preparing', 'ready')
      )
    )
  );

drop policy if exists "Staff update orders they can access" on public.orders;
create policy "Staff update orders in their permitted workflow"
  on public.orders for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and payment_status = 'paid'
        and submitted_at is not null
        and status in ('submitted', 'preparing')
      )
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and payment_status = 'paid'
        and submitted_at is not null
        and status in ('preparing', 'ready')
      )
    )
  );

drop policy if exists "Owners and waiters view items, kitchen views submitted items"
  on public.order_items;
create policy "Owners and waiters view items, kitchen views paid submitted items"
  on public.order_items for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and exists (
          select 1 from public.orders o
           where o.id = order_items.order_id
             and o.restaurant_id = order_items.restaurant_id
             and o.payment_status = 'paid'
             and o.submitted_at is not null
             and o.status in ('submitted', 'preparing', 'ready')
        )
      )
    )
  );

drop policy if exists "Staff view history of orders they can access" on public.order_changes;
create policy "Staff view history of orders they can access"
  on public.order_changes for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and exists (
          select 1 from public.orders o
           where o.id = order_changes.order_id
             and o.restaurant_id = order_changes.restaurant_id
             and o.payment_status = 'paid'
             and o.submitted_at is not null
             and o.status in ('submitted', 'preparing', 'ready')
        )
      )
    )
  );

-- Payment insert access remains owner/waiter-only and tenant-scoped, and now
-- matches the trigger's awaiting-payment requirement.
drop policy if exists "Owners and waiters record payments" on public.payments;
create policy "Owners and waiters record payments for awaiting orders"
  on public.payments for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and recorded_by = (select auth.uid())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
    )
    and exists (
      select 1 from public.orders o
       where o.id = payments.order_id
         and o.restaurant_id = payments.restaurant_id
         and o.status = 'awaiting_payment'
         and o.total_amount > 0
    )
  );
