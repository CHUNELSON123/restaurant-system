-- Per-item kitchen workflow and payment release.
-- Additive migration: preserves existing order, order-item, payment and refund rows.
-- Apply only after review and after a Supabase backup.

create type public.order_item_status as enum (
  'awaiting_payment',
  'submitted',
  'preparing',
  'ready',
  'issue_reported',
  'served',
  'cancelled'
);

alter table public.order_items
  add column kitchen_status public.order_item_status not null default 'awaiting_payment',
  add column is_paid boolean not null default false,
  add column order_change_id uuid,
  add column kitchen_note text,
  add column served_at timestamptz;

alter table public.order_items
  add constraint order_items_order_change_id_fkey
  foreign key (order_change_id) references public.order_changes(id) on delete restrict;

alter table public.payments
  add column order_change_id uuid,
  add column mobile_money_provider text;

alter table public.payments
  add constraint payments_order_change_id_fkey
  foreign key (order_change_id) references public.order_changes(id) on delete restrict;

alter table public.payments
  add constraint payments_mobile_money_provider_check
  check (
    mobile_money_provider is null
    or (method = 'mobile_money' and mobile_money_provider in ('mtn', 'orange'))
  );

create index order_items_kitchen_queue_idx
  on public.order_items (restaurant_id, kitchen_status, created_at)
  where is_paid = true;

create index order_items_order_change_idx
  on public.order_items (order_change_id)
  where order_change_id is not null;

create index payments_order_change_idx
  on public.payments (order_change_id)
  where order_change_id is not null;

-- Any previously active order that is not fully paid must return to the
-- payment-waiting stage before the kitchen visibility rules are tightened.
-- Existing payment rows remain intact and count toward the remaining balance.
update public.orders
   set status = 'awaiting_payment',
       submitted_at = null
 where status in ('submitted', 'preparing', 'ready')
   and payment_status <> 'paid';

-- Backfill current items to match their parent order's existing progress.
update public.order_items oi
   set is_paid = (o.status in ('submitted', 'preparing', 'ready', 'served')),
       kitchen_status = case
         when o.status = 'cancelled' then 'cancelled'::public.order_item_status
         when o.status = 'served' then 'served'::public.order_item_status
         when o.status = 'ready' then 'ready'::public.order_item_status
         when o.status = 'preparing' then 'preparing'::public.order_item_status
         when o.status = 'submitted' then 'submitted'::public.order_item_status
         else 'awaiting_payment'::public.order_item_status
       end
  from public.orders o
 where o.id = oi.order_id;

-- Recompute the parent order's progress from its released items. A transaction-
-- local flag is set only by the security-definer recalculation function.
create or replace function public.recompute_order_workflow_status(_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _current_status public.order_status;
  _target_status public.order_status;
  _has_preparing boolean;
  _has_submitted boolean;
  _has_ready boolean;
  _all_paid_terminal boolean;
  _has_served boolean;
  _has_unpaid_pending boolean;
  _previous_setting text;
begin
  select status into _current_status
    from public.orders
   where id = _order_id
   for update;

  if not found or _current_status in ('cancelled', 'served', 'draft', 'awaiting_payment') then
    return;
  end if;

  select
    coalesce(bool_or(is_paid and kitchen_status in ('preparing', 'issue_reported')), false),
    coalesce(bool_or(is_paid and kitchen_status = 'submitted'), false),
    coalesce(bool_or(is_paid and kitchen_status = 'ready'), false),
    coalesce(bool_and(kitchen_status in ('served', 'cancelled')) filter (where is_paid), false),
    coalesce(bool_or(is_paid and kitchen_status = 'served'), false),
    coalesce(bool_or(not is_paid and kitchen_status = 'awaiting_payment'), false)
  into
    _has_preparing,
    _has_submitted,
    _has_ready,
    _all_paid_terminal,
    _has_served,
    _has_unpaid_pending
  from public.order_items
  where order_id = _order_id;

  _target_status := null;

  if _has_preparing then
    _target_status := 'preparing';
  elsif _has_submitted then
    _target_status := 'submitted';
  elsif _has_ready then
    _target_status := 'ready';
  elsif _all_paid_terminal and _has_served then
    _target_status := case
      when _has_unpaid_pending then 'ready'::public.order_status
      else 'served'::public.order_status
    end;
  end if;

  if _target_status is null or _target_status = _current_status then
    return;
  end if;

  _previous_setting := current_setting('app.allow_order_status_recompute', true);
  perform set_config('app.allow_order_status_recompute', 'on', true);

  update public.orders
     set status = _target_status
   where id = _order_id
     and status not in ('cancelled', 'served');

  perform set_config(
    'app.allow_order_status_recompute',
    coalesce(_previous_setting, 'off'),
    true
  );
end
$$;

-- Recalculate money and release individual items only when their own payment
-- group is fully covered. Additional payments reference a specific OrderChange.
create or replace function public.recompute_order_payment_status(_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _paid bigint;
  _refunded bigint;
  _total bigint;
  _initial_total bigint;
  _initial_paid bigint;
  _initial_refunded bigint;
  _change record;
  _change_total bigint;
  _change_paid bigint;
  _change_refunded bigint;
  _previous_setting text;
begin
  select total_amount
    into _total
    from public.orders
   where id = _order_id
   for update;

  if not found then
    return;
  end if;

  select coalesce(sum(amount), 0) into _paid
    from public.payments
   where order_id = _order_id;

  select coalesce(sum(amount), 0) into _refunded
    from public.refunds
   where order_id = _order_id;

  select coalesce(sum(line_total), 0) into _initial_total
    from public.order_items
   where order_id = _order_id
     and order_change_id is null
     and kitchen_status <> 'cancelled';

  select coalesce(sum(amount), 0) into _initial_paid
    from public.payments
   where order_id = _order_id
     and order_change_id is null;

  select coalesce(sum(r.amount), 0) into _initial_refunded
    from public.refunds r
    join public.payments p on p.id = r.payment_id
   where p.order_id = _order_id
     and p.order_change_id is null;

  _previous_setting := current_setting('app.allow_order_status_recompute', true);
  perform set_config('app.allow_order_status_recompute', 'on', true);

  update public.orders
     set payment_status = (case
       when _paid = 0 then 'unpaid'
       when _refunded >= _paid then 'refunded'
       when _paid - _refunded >= _total then 'paid'
       else 'partially_paid'
     end)::public.payment_status,
     status = case
       when status = 'awaiting_payment'
        and _initial_total > 0
        and _initial_paid - _initial_refunded >= _initial_total
       then 'submitted'::public.order_status
       else status
     end,
     submitted_at = case
       when status = 'awaiting_payment'
        and _initial_total > 0
        and _initial_paid - _initial_refunded >= _initial_total
       then coalesce(submitted_at, now())
       else submitted_at
     end
   where id = _order_id;

  perform set_config(
    'app.allow_order_status_recompute',
    coalesce(_previous_setting, 'off'),
    true
  );

  -- Release original items after the initial payment group is complete.
  if _initial_total > 0 and _initial_paid - _initial_refunded >= _initial_total then
    update public.order_items
       set is_paid = true,
           kitchen_status = 'submitted'
     where order_id = _order_id
       and order_change_id is null
       and not is_paid
       and kitchen_status = 'awaiting_payment';
  end if;

  -- Release each additional item group only after the payments linked to that
  -- exact OrderChange cover its current, non-cancelled value.
  for _change in
    select distinct order_change_id
      from public.order_items
     where order_id = _order_id
       and order_change_id is not null
       and not is_paid
  loop
    select coalesce(sum(line_total), 0) into _change_total
      from public.order_items
     where order_id = _order_id
       and order_change_id = _change.order_change_id
       and kitchen_status <> 'cancelled';

    select coalesce(sum(amount), 0) into _change_paid
      from public.payments
     where order_id = _order_id
       and order_change_id = _change.order_change_id;

    select coalesce(sum(r.amount), 0) into _change_refunded
      from public.refunds r
      join public.payments p on p.id = r.payment_id
     where p.order_id = _order_id
       and p.order_change_id = _change.order_change_id;

    if _change_total > 0 and _change_paid - _change_refunded >= _change_total then
      update public.order_items
         set is_paid = true,
             kitchen_status = 'submitted'
       where order_id = _order_id
         and order_change_id = _change.order_change_id
         and not is_paid
         and kitchen_status = 'awaiting_payment';
    end if;
  end loop;

  perform public.recompute_order_workflow_status(_order_id);
end
$$;

-- Direct order header updates are limited to entering the payment stage and
-- cancellation. Kitchen progress is derived from individual order items.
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
       and current_setting('app.allow_order_status_recompute', true) is distinct from 'on'
       and not (
         old.status = 'awaiting_payment'
         and new.status = 'submitted'
         and new.payment_status in ('paid', 'partially_paid')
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
    elsif old.status = 'draft' and new.status = 'awaiting_payment' then
      if not (_is_owner or _is_waiter) then
        raise exception 'Only an owner or waiter can submit an order for payment';
      end if;
    else
      raise exception 'Order progress is managed by item statuses and confirmed payments';
    end if;
  end if;

  return new;
end
$$;

create or replace function public.orders_require_cancellation_reason()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'cancelled'
     and length(btrim(coalesce(new.cancellation_reason, ''))) = 0 then
    raise exception 'A cancellation reason is required';
  end if;
  return new;
end
$$;

create trigger orders_require_cancellation_reason
before insert or update of status, cancellation_reason on public.orders
for each row execute function public.orders_require_cancellation_reason();

create or replace function public.orders_cancel_active_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from new.status then
    update public.order_items
       set kitchen_status = 'cancelled'
     where order_id = new.id
       and kitchen_status not in ('served', 'cancelled');
  end if;
  return null;
end
$$;

create trigger orders_cancel_active_items
after update of status on public.orders
for each row execute function public.orders_cancel_active_items();

-- Items inserted after the order reaches the kitchen get their own OrderChange
-- and remain unavailable to Kitchen Staff until that change is fully paid.
create or replace function public.order_items_prepare()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _order public.orders%rowtype;
  _menu public.menu_items%rowtype;
  _order_status public.order_status;
  _is_owner boolean;
  _is_waiter boolean;
  _is_kitchen_staff boolean;
begin
  if pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    select * into _order
      from public.orders
     where id = new.order_id;

    if not found then
      raise exception 'Order not found';
    end if;
    if _order.status in ('cancelled', 'served') then
      raise exception 'Items cannot be added to a closed order';
    end if;

    select * into _menu
      from public.menu_items
     where id = new.menu_item_id
       and restaurant_id = _order.restaurant_id
       and is_available = true;

    if not found then
      raise exception 'Menu item not found or unavailable in this restaurant';
    end if;

    new.restaurant_id := _order.restaurant_id;
    new.item_name := _menu.name;
    new.unit_price := _menu.price;
    new.is_paid := false;
    new.kitchen_status := 'awaiting_payment';
    new.kitchen_note := null;
    new.served_at := null;
    new.order_change_id := null;

    if _order.status in ('submitted', 'preparing', 'ready') then
      if _order.payment_status not in ('paid', 'partially_paid') then
        raise exception 'Additional items require an order that has already received payment';
      end if;

      insert into public.order_changes (
        restaurant_id,
        order_id,
        change_type,
        details,
        changed_by
      )
      values (
        _order.restaurant_id,
        _order.id,
        'item_added',
        jsonb_build_object(
          'item_name', _menu.name,
          'unit_price', _menu.price,
          'quantity', new.quantity,
          'additional_amount', _menu.price * new.quantity,
          'payment_required', true
        ),
        auth.uid()
      )
      returning id into new.order_change_id;
    elsif _order.status not in ('draft', 'awaiting_payment') then
      raise exception 'Items cannot be added to this order state';
    end if;

    return new;
  end if;

  if new.order_id <> old.order_id
     or new.restaurant_id <> old.restaurant_id
     or new.item_name <> old.item_name
     or new.unit_price <> old.unit_price
     or new.order_change_id is distinct from old.order_change_id
     or new.menu_item_id is distinct from old.menu_item_id
     or new.is_paid is distinct from old.is_paid
     or new.served_at is distinct from old.served_at then
    raise exception 'Order item identity and system-managed fields cannot be edited';
  end if;

  _is_owner := public.has_role(auth.uid(), 'owner');
  _is_waiter := public.has_role(auth.uid(), 'waiter');
  _is_kitchen_staff := public.has_role(auth.uid(), 'kitchen_staff');

  if _is_kitchen_staff or _is_owner then
    if not old.is_paid then
      raise exception 'Kitchen staff cannot update an unpaid item';
    end if;
    if (to_jsonb(new) - 'kitchen_status' - 'kitchen_note' - 'updated_at')
       <> (to_jsonb(old) - 'kitchen_status' - 'kitchen_note' - 'updated_at') then
      raise exception 'Kitchen staff can only update the kitchen status and kitchen note';
    end if;
    if new.kitchen_status is distinct from old.kitchen_status then
      if not (
        (old.kitchen_status = 'submitted' and new.kitchen_status in ('preparing', 'issue_reported'))
        or (old.kitchen_status = 'preparing' and new.kitchen_status in ('ready', 'issue_reported'))
        or (old.kitchen_status = 'ready' and new.kitchen_status = 'issue_reported')
        or (old.kitchen_status = 'issue_reported' and new.kitchen_status in ('preparing', 'ready'))
        or (_is_owner and old.kitchen_status = 'ready' and new.kitchen_status = 'served')
      ) then
        raise exception 'Invalid kitchen item status transition';
      end if;
      if _is_owner and old.kitchen_status = 'ready' and new.kitchen_status = 'served' then
        new.served_at := now();
      end if;
      if new.kitchen_status = 'issue_reported'
         and length(btrim(coalesce(new.kitchen_note, ''))) = 0 then
        raise exception 'A kitchen note is required when reporting an issue';
      end if;
    end if;
    return new;
  end if;

  if _is_owner or _is_waiter then
    if new.is_paid is distinct from old.is_paid
       or new.kitchen_note is distinct from old.kitchen_note then
      raise exception 'Payment release and kitchen notes are system-managed';
    end if;

    if new.kitchen_status is distinct from old.kitchen_status then
      if old.kitchen_status = 'ready' and new.kitchen_status = 'served' and old.is_paid then
        new.served_at := now();
        return new;
      elsif old.kitchen_status in ('submitted', 'preparing', 'ready', 'issue_reported')
         and new.kitchen_status = 'cancelled'
         and old.is_paid then
        return new;
      elsif old.kitchen_status = 'awaiting_payment'
         and new.kitchen_status = 'cancelled'
         and not old.is_paid then
        return new;
      else
        raise exception 'Only ready paid items can be served; active items may be removed';
      end if;
    end if;

    select status into _order_status
      from public.orders
     where id = old.order_id;

    if old.is_paid then
      if new.quantity > old.quantity then
        raise exception 'Increasing a paid item quantity requires adding a new item';
      end if;
      if new.quantity < 1 then
        raise exception 'Item quantity must remain at least one';
      end if;
      if _order_status not in ('submitted', 'preparing', 'ready') then
        raise exception 'Paid items on this order can no longer be edited';
      end if;
      return new;
    end if;

    if _order_status not in ('draft', 'awaiting_payment') then
      raise exception 'Unpaid items can only be edited before initial payment';
    end if;
    return new;
  end if;

  raise exception 'You are not allowed to update this order item';
end
$$;

create or replace function public.order_items_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _order_status public.order_status;
begin
  if pg_trigger_depth() > 1 or auth.uid() is null then
    return old;
  end if;

  if old.is_paid then
    raise exception 'Paid item history cannot be deleted; remove it through the item workflow';
  end if;

  select status into _order_status
    from public.orders
   where id = old.order_id;

  if _order_status in ('draft', 'awaiting_payment') then
    return old;
  end if;

  raise exception 'Unpaid additions to an active order must be cancelled, not deleted';
end
$$;

create trigger order_items_delete_guard
before delete on public.order_items
for each row execute function public.order_items_delete_guard();

create or replace function public.order_items_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _order_id uuid := case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  _restaurant_id uuid;
begin
  if pg_trigger_depth() > 1 then
    return null;
  end if;

  update public.orders
     set total_amount = coalesce((
       select sum(line_total)
         from public.order_items
        where order_id = _order_id
          and kitchen_status <> 'cancelled'
     ), 0)
   where id = _order_id
  returning restaurant_id into _restaurant_id;

  if _restaurant_id is null then
    return null;
  end if;

  perform public.recompute_order_payment_status(_order_id);

  if tg_op = 'DELETE' then
    insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
    values (
      _restaurant_id, _order_id, 'item_removed',
      jsonb_build_object(
        'item_name', old.item_name,
        'unit_price', old.unit_price,
        'quantity', old.quantity
      ),
      auth.uid()
    );
  elsif tg_op = 'UPDATE' then
    if new.kitchen_status is distinct from old.kitchen_status then
      if new.kitchen_status = 'cancelled' then
        insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
        values (
          _restaurant_id, _order_id, 'item_removed',
          jsonb_build_object(
            'item_id', new.id,
            'item_name', old.item_name,
            'unit_price', old.unit_price,
            'quantity', old.quantity,
            'was_paid', old.is_paid,
            'refund_review_required', old.is_paid,
            'refund_amount_due', case when old.is_paid then old.line_total else 0 end
          ),
          auth.uid()
        );
      else
        insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
        values (
          _restaurant_id, _order_id, 'status_changed',
          jsonb_strip_nulls(jsonb_build_object(
            'item_id', new.id,
            'item_name', new.item_name,
            'from', old.kitchen_status,
            'to', new.kitchen_status,
            'kitchen_note', new.kitchen_note
          )),
          auth.uid()
        );
      end if;
    elsif new.quantity <> old.quantity or new.notes is distinct from old.notes then
      insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
      values (
        _restaurant_id, _order_id, 'item_updated',
        jsonb_strip_nulls(jsonb_build_object(
          'item_id', new.id,
          'item_name', new.item_name,
          'quantity_from', old.quantity,
          'quantity_to', new.quantity,
          'notes_from', old.notes,
          'notes_to', new.notes,
          'refund_review_required', old.is_paid and new.quantity < old.quantity,
          'refund_amount_due', case
            when old.is_paid and new.quantity < old.quantity
            then (old.quantity - new.quantity)::bigint * old.unit_price
            else 0
          end
        )),
        auth.uid()
      );
    end if;
  end if;

  perform public.recompute_order_workflow_status(_order_id);
  return null;
end
$$;

-- Payments on a paid order must reference the OrderChange they settle.
create or replace function public.payments_prepare()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _order public.orders%rowtype;
  _paid bigint;
  _initial_total bigint;
  _change_total bigint;
  _change_paid bigint;
begin
  select * into _order
    from public.orders
   where id = new.order_id
     and restaurant_id = new.restaurant_id
   for update;

  if not found then
    raise exception 'Order not found in this restaurant';
  end if;

  if new.method not in ('cash', 'mobile_money') then
    raise exception 'Only Cash, MTN Mobile Money, and Orange Money are supported';
  end if;

  if new.method = 'mobile_money' then
    if new.mobile_money_provider is null
       or new.mobile_money_provider not in ('mtn', 'orange') then
      raise exception 'Select MTN or Orange Money for a mobile money payment';
    end if;
  elsif new.mobile_money_provider is not null then
    raise exception 'A mobile money provider can only be set for mobile money payments';
  end if;

  -- Keep one payment method per order. MTN and Orange are distinct methods
  -- when the common method is Mobile Money.
  if exists (
    select 1
      from public.payments p
     where p.order_id = new.order_id
       and (
         p.method <> new.method
         or (new.method = 'mobile_money' and p.mobile_money_provider is distinct from new.mobile_money_provider)
       )
  ) then
    raise exception 'Use the original payment method and provider for this order';
  end if;

  if new.order_change_id is null then
    if _order.status <> 'awaiting_payment' then
      raise exception 'Initial payments can only be recorded for orders awaiting payment';
    end if;

    select coalesce(sum(line_total), 0) into _initial_total
      from public.order_items
     where order_id = new.order_id
       and order_change_id is null
       and kitchen_status <> 'cancelled';

    select coalesce(sum(amount), 0) into _paid
      from public.payments
     where order_id = new.order_id
       and order_change_id is null;

    if _initial_total <= 0 then
      raise exception 'An order must have items before payment';
    end if;
    if _paid + new.amount > _initial_total then
      raise exception 'Initial payment exceeds the remaining order balance';
    end if;
  else
    if _order.status not in ('submitted', 'preparing', 'ready') then
      raise exception 'Additional item payments require an open order already sent to the kitchen';
    end if;

    if not exists (
      select 1
        from public.order_changes c
       where c.id = new.order_change_id
         and c.order_id = new.order_id
         and c.restaurant_id = new.restaurant_id
         and c.change_type = 'item_added'
    ) then
      raise exception 'Additional payment must reference an item addition for this order';
    end if;

    select coalesce(sum(line_total), 0) into _change_total
      from public.order_items
     where order_id = new.order_id
       and order_change_id = new.order_change_id
       and kitchen_status <> 'cancelled';

    select coalesce(sum(amount), 0) into _change_paid
      from public.payments
     where order_id = new.order_id
       and order_change_id = new.order_change_id;

    if _change_total <= 0 then
      raise exception 'There are no active items awaiting payment for this change';
    end if;
    if _change_paid + new.amount > _change_total then
      raise exception 'Additional payment exceeds the amount of the added items';
    end if;
  end if;

  if auth.uid() is not null then
    new.recorded_by := auth.uid();
  end if;
  return new;
end
$$;

-- Kitchen sees an order header only if it has at least one paid item released
-- to the active kitchen workflow. Unpaid additions stay invisible.
drop policy if exists "Owners and waiters view orders, kitchen views paid submitted orders"
  on public.orders;
create policy "Staff view orders allowed for their role and released items"
  on public.orders for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and status in ('submitted', 'preparing', 'ready')
        and exists (
          select 1 from public.order_items oi
           where oi.order_id = orders.id
             and oi.restaurant_id = orders.restaurant_id
             and oi.is_paid
             and oi.kitchen_status in ('submitted', 'preparing', 'ready', 'issue_reported')
        )
      )
    )
  );

drop policy if exists "Staff update orders in their permitted workflow" on public.orders;
create policy "Owners and waiters update order headers"
  on public.orders for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
    )
  )
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
    )
  );

drop policy if exists "Owners and waiters view items, kitchen views paid submitted items"
  on public.order_items;
create policy "Staff view order items released to their role"
  on public.order_items for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and is_paid
        and kitchen_status in ('submitted', 'preparing', 'ready', 'issue_reported')
      )
    )
  );

drop policy if exists "Owners and waiters update items" on public.order_items;
create policy "Staff update permitted order items"
  on public.order_items for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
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
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and is_paid
        and kitchen_status in ('preparing', 'ready', 'issue_reported')
      )
    )
  );

-- Kitchen does not receive OrderChange records for unpaid additions.
drop policy if exists "Staff view history of orders they can access" on public.order_changes;
create policy "Staff view permitted order change history"
  on public.order_changes for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and exists (
          select 1 from public.order_items oi
           where oi.order_change_id = order_changes.id
             and oi.order_id = order_changes.order_id
             and oi.restaurant_id = order_changes.restaurant_id
             and oi.is_paid
        )
      )
    )
  );

drop policy if exists "Owners and waiters record payments for awaiting orders" on public.payments;
create policy "Owners and waiters record valid order payments"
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
         and (
           (payments.order_change_id is null and o.status = 'awaiting_payment')
           or (
             payments.order_change_id is not null
             and o.status in ('submitted', 'preparing', 'ready')
             and exists (
               select 1 from public.order_changes c
                where c.id = payments.order_change_id
                  and c.order_id = o.id
                  and c.restaurant_id = o.restaurant_id
                  and c.change_type = 'item_added'
             )
           )
         )
    )
  );

-- Kitchen item updates go through this RPC. The trigger remains the
-- authoritative transition check and receives the original auth.uid().
create or replace function public.set_order_item_kitchen_status(
  _order_item_id uuid,
  _status public.order_item_status,
  _kitchen_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_role(auth.uid(), 'kitchen_staff') then
    raise exception 'Kitchen staff role required';
  end if;

  update public.order_items
     set kitchen_status = _status,
         kitchen_note = coalesce(_kitchen_note, kitchen_note)
   where id = _order_item_id
     and restaurant_id = (select public.current_restaurant_id());

  if not found then
    raise exception 'Order item not found';
  end if;
end
$$;

revoke execute on function public.recompute_order_workflow_status(uuid)
  from public, anon, authenticated;
grant execute on function public.recompute_order_workflow_status(uuid)
  to service_role;
revoke execute on function public.orders_require_cancellation_reason()
  from public, anon, authenticated;
revoke execute on function public.orders_cancel_active_items()
  from public, anon, authenticated;
revoke execute on function public.order_items_delete_guard()
  from public, anon, authenticated;
revoke execute on function public.set_order_item_kitchen_status(uuid, public.order_item_status, text)
  from public, anon;
grant execute on function public.set_order_item_kitchen_status(uuid, public.order_item_status, text)
  to authenticated, service_role;
