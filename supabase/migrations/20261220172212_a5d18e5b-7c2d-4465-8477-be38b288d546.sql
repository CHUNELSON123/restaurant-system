-- ============ Types ============
create type public.app_role as enum ('owner', 'waiter', 'kitchen_staff');
create type public.order_status as enum ('draft', 'submitted', 'preparing', 'ready', 'served', 'cancelled');
create type public.payment_status as enum ('unpaid', 'partially_paid', 'paid', 'refunded');
create type public.payment_method as enum ('cash', 'mobile_money', 'card', 'other');
create type public.order_change_type as enum ('status_changed', 'order_cancelled', 'item_added', 'item_updated', 'item_removed');

-- ============ Tables ============
create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  currency text not null default 'XAF' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete restrict,
  full_name text not null check (length(btrim(full_name)) > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_restaurant_id_idx on public.profiles (restaurant_id);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now()
);

create table public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  label text not null check (length(btrim(label)) > 0),
  capacity integer check (capacity is null or capacity > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, label),
  unique (id, restaurant_id)
);

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  description text,
  category text,
  price integer not null check (price >= 0),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index menu_items_restaurant_id_idx on public.menu_items (restaurant_id, is_available);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete restrict,
  dining_table_id uuid,
  created_by uuid not null references public.profiles(id),
  status public.order_status not null default 'draft',
  payment_status public.payment_status not null default 'unpaid',
  total_amount integer not null default 0 check (total_amount >= 0),
  notes text,
  submitted_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id),
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, restaurant_id),
  foreign key (dining_table_id, restaurant_id)
    references public.dining_tables (id, restaurant_id) on delete set null (dining_table_id)
);
create index orders_restaurant_status_idx on public.orders (restaurant_id, status);
create index orders_restaurant_created_idx on public.orders (restaurant_id, created_at desc);
create index orders_dining_table_idx on public.orders (dining_table_id, restaurant_id);
create index orders_created_by_idx on public.orders (created_by);
create index orders_cancelled_by_idx on public.orders (cancelled_by);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  restaurant_id uuid not null default '00000000-0000-0000-0000-000000000000',
  menu_item_id uuid references public.menu_items(id) on delete set null,
  item_name text not null default '',
  unit_price integer not null default 0 check (unit_price >= 0),
  quantity integer not null default 1 check (quantity > 0),
  line_total integer generated always as (unit_price * quantity) stored,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete cascade
);
create index order_items_order_idx on public.order_items (order_id, restaurant_id);
create index order_items_menu_item_idx on public.order_items (menu_item_id);
create index order_items_restaurant_idx on public.order_items (restaurant_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  order_id uuid not null,
  amount integer not null check (amount > 0),
  method public.payment_method not null,
  external_reference text,
  recorded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (id, order_id),
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete restrict
);
create index payments_order_idx on public.payments (order_id, restaurant_id);
create index payments_restaurant_created_idx on public.payments (restaurant_id, created_at desc);
create index payments_recorded_by_idx on public.payments (recorded_by);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  order_id uuid not null,
  payment_id uuid not null,
  amount integer not null check (amount > 0),
  reason text not null check (length(btrim(reason)) > 0),
  refunded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete restrict,
  foreign key (payment_id, order_id)
    references public.payments (id, order_id) on delete restrict
);
create index refunds_order_idx on public.refunds (order_id, restaurant_id);
create index refunds_payment_idx on public.refunds (payment_id, order_id);
create index refunds_restaurant_created_idx on public.refunds (restaurant_id, created_at desc);
create index refunds_refunded_by_idx on public.refunds (refunded_by);

create table public.order_changes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  order_id uuid not null,
  change_type public.order_change_type not null,
  details jsonb not null default '{}'::jsonb,
  changed_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key (order_id, restaurant_id)
    references public.orders (id, restaurant_id) on delete cascade
);
create index order_changes_order_idx on public.order_changes (order_id, restaurant_id, created_at);
create index order_changes_restaurant_idx on public.order_changes (restaurant_id);
create index order_changes_changed_by_idx on public.order_changes (changed_by);

-- ============ Grants ============
grant select, update on public.restaurants to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.user_roles to authenticated;
grant select, insert, update, delete on public.dining_tables to authenticated;
grant select, insert, update, delete on public.menu_items to authenticated;
grant select, insert, update on public.orders to authenticated;
grant select, insert, update, delete on public.order_items to authenticated;
grant select, insert on public.payments to authenticated;
grant select, insert on public.refunds to authenticated;
grant select on public.order_changes to authenticated;
grant all on public.restaurants, public.profiles, public.user_roles, public.dining_tables,
  public.menu_items, public.orders, public.order_items, public.payments, public.refunds,
  public.order_changes to service_role;

-- ============ Access helper functions ============
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

-- The restaurant of the signed-in, active employee; null for anyone else.
create or replace function public.current_restaurant_id()
returns uuid language sql stable security definer set search_path = public as $$
  select restaurant_id from public.profiles where id = auth.uid() and is_active
$$;

revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;
revoke execute on function public.current_restaurant_id() from public, anon;
grant execute on function public.current_restaurant_id() to authenticated, service_role;

-- ============ Row level security ============
alter table public.restaurants enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.dining_tables enable row level security;
alter table public.menu_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.refunds enable row level security;
alter table public.order_changes enable row level security;

-- restaurants
create policy "Employees view their restaurant" on public.restaurants for select to authenticated
  using (id = (select public.current_restaurant_id()));
create policy "Owners update their restaurant" on public.restaurants for update to authenticated
  using (id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')))
  with check (id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));

-- profiles
create policy "Employees view own profile and colleagues" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or restaurant_id = (select public.current_restaurant_id()));
create policy "Owners update profiles in their restaurant" on public.profiles for update to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')))
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));

-- user_roles
create policy "Employees view own role, owners view staff roles" on public.user_roles for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      (select public.has_role((select auth.uid()), 'owner'))
      and exists (select 1 from public.profiles p
                  where p.id = user_roles.user_id and p.restaurant_id = (select public.current_restaurant_id()))
    )
  );

-- dining_tables
create policy "Employees view tables" on public.dining_tables for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()));
create policy "Owners add tables" on public.dining_tables for insert to authenticated
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));
create policy "Owners update tables" on public.dining_tables for update to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')))
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));
create policy "Owners delete tables" on public.dining_tables for delete to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));

-- menu_items
create policy "Employees view menu" on public.menu_items for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()));
create policy "Owners add menu items" on public.menu_items for insert to authenticated
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));
create policy "Owners update menu items" on public.menu_items for update to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')))
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));
create policy "Owners delete menu items" on public.menu_items for delete to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));

-- orders
create policy "Owners and waiters view orders, kitchen views submitted orders" on public.orders for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or ((select public.has_role((select auth.uid()), 'kitchen_staff')) and submitted_at is not null)
    )
  );
create policy "Owners and waiters create orders" on public.orders for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and created_by = (select auth.uid())
    and status = 'draft'
    and ((select public.has_role((select auth.uid()), 'owner')) or (select public.has_role((select auth.uid()), 'waiter')))
  );
create policy "Staff update orders they can access" on public.orders for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or ((select public.has_role((select auth.uid()), 'kitchen_staff')) and submitted_at is not null)
    )
  )
  with check (restaurant_id = (select public.current_restaurant_id()));

-- order_items
create policy "Owners and waiters view items, kitchen views submitted items" on public.order_items for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and exists (select 1 from public.orders o where o.id = order_items.order_id and o.submitted_at is not null)
      )
    )
  );
create policy "Owners and waiters add items" on public.order_items for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and ((select public.has_role((select auth.uid()), 'owner')) or (select public.has_role((select auth.uid()), 'waiter')))
  );
create policy "Owners and waiters update items" on public.order_items for update to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and ((select public.has_role((select auth.uid()), 'owner')) or (select public.has_role((select auth.uid()), 'waiter')))
  )
  with check (restaurant_id = (select public.current_restaurant_id()));
create policy "Owners and waiters remove items" on public.order_items for delete to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and ((select public.has_role((select auth.uid()), 'owner')) or (select public.has_role((select auth.uid()), 'waiter')))
  );

-- payments
create policy "Owners and waiters view payments" on public.payments for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and ((select public.has_role((select auth.uid()), 'owner')) or (select public.has_role((select auth.uid()), 'waiter')))
  );
create policy "Owners and waiters record payments" on public.payments for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and recorded_by = (select auth.uid())
    and ((select public.has_role((select auth.uid()), 'owner')) or (select public.has_role((select auth.uid()), 'waiter')))
  );

-- refunds
create policy "Owners view refunds" on public.refunds for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.has_role((select auth.uid()), 'owner')));
create policy "Owners issue refunds" on public.refunds for insert to authenticated
  with check (
    restaurant_id = (select public.current_restaurant_id())
    and refunded_by = (select auth.uid())
    and (select public.has_role((select auth.uid()), 'owner'))
  );

-- order_changes (written only by database triggers)
create policy "Staff view history of orders they can access" on public.order_changes for select to authenticated
  using (
    restaurant_id = (select public.current_restaurant_id())
    and (
      (select public.has_role((select auth.uid()), 'owner'))
      or (select public.has_role((select auth.uid()), 'waiter'))
      or (
        (select public.has_role((select auth.uid()), 'kitchen_staff'))
        and exists (select 1 from public.orders o where o.id = order_changes.order_id and o.submitted_at is not null)
      )
    )
  );

-- ============ Trigger functions ============
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.profiles_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (new.id <> old.id or new.restaurant_id <> old.restaurant_id) then
    raise exception 'An employee cannot be moved to another restaurant';
  end if;
  return new;
end $$;

create or replace function public.recompute_order_payment_status(_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  _paid bigint;
  _refunded bigint;
begin
  select coalesce(sum(amount), 0) into _paid from public.payments where order_id = _order_id;
  select coalesce(sum(amount), 0) into _refunded from public.refunds where order_id = _order_id;
  update public.orders
     set payment_status = (case
       when _paid = 0 then 'unpaid'
       when _refunded >= _paid then 'refunded'
       when _paid - _refunded >= total_amount then 'paid'
       else 'partially_paid' end)::public.payment_status
   where id = _order_id;
end $$;

create or replace function public.orders_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid();
  _is_owner boolean;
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

  -- Totals recalculated by other triggers, and administrator maintenance, skip the checks.
  if pg_trigger_depth() > 1 or _uid is null then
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

  if not _is_owner and public.has_role(_uid, 'kitchen_staff') then
    if (to_jsonb(new) - 'status' - 'updated_at') <> (to_jsonb(old) - 'status' - 'updated_at') then
      raise exception 'Kitchen staff can only change the order status';
    end if;
    if new.status <> old.status
       and not (old.status in ('submitted', 'preparing') and new.status in ('preparing', 'ready')) then
      raise exception 'Kitchen staff can only mark an order as preparing or ready';
    end if;
  end if;

  if new.status <> old.status then
    if old.status = 'cancelled' then
      raise exception 'A cancelled order cannot be reopened';
    end if;
    if new.status = 'draft' then
      raise exception 'An order cannot go back to draft';
    end if;
    if new.status = 'cancelled' then
      if old.payment_status <> 'unpaid' and not _is_owner then
        raise exception 'Only an owner can cancel an order that has payments';
      end if;
      new.cancelled_at := now();
      new.cancelled_by := _uid;
    elsif old.status = 'draft' then
      new.submitted_at := now();
    end if;
  end if;

  return new;
end $$;

create or replace function public.orders_log_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status <> old.status then
    insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
    values (
      new.restaurant_id, new.id,
      case when new.status = 'cancelled' then 'order_cancelled' else 'status_changed' end::public.order_change_type,
      jsonb_strip_nulls(jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.cancellation_reason)),
      auth.uid()
    );
  end if;
  return null;
end $$;

create or replace function public.order_items_prepare()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _order public.orders%rowtype;
  _menu public.menu_items%rowtype;
begin
  if tg_op = 'INSERT' then
    select * into _order from public.orders where id = new.order_id;
    if not found then
      raise exception 'Order not found';
    end if;
    if _order.status = 'cancelled' then
      raise exception 'Items cannot be added to a cancelled order';
    end if;
    select * into _menu from public.menu_items
     where id = new.menu_item_id and restaurant_id = _order.restaurant_id;
    if not found then
      raise exception 'Menu item not found in this restaurant';
    end if;
    if not _menu.is_available then
      raise exception 'This menu item is not available';
    end if;
    new.restaurant_id := _order.restaurant_id;
    new.item_name := _menu.name;
    new.unit_price := _menu.price;
    return new;
  end if;

  if new.order_id <> old.order_id
     or new.restaurant_id <> old.restaurant_id
     or new.item_name <> old.item_name
     or new.unit_price <> old.unit_price
     or (new.menu_item_id is distinct from old.menu_item_id and new.menu_item_id is not null) then
    raise exception 'The item, its name and its price are fixed once ordered';
  end if;
  return new;
end $$;

create or replace function public.order_items_after_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _order_id uuid := case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  _restaurant_id uuid;
  _status public.order_status;
begin
  update public.orders
     set total_amount = coalesce((select sum(line_total) from public.order_items where order_id = _order_id), 0)
   where id = _order_id
  returning restaurant_id, status into _restaurant_id, _status;

  if _restaurant_id is null then
    return null; -- the order itself is being removed
  end if;

  perform public.recompute_order_payment_status(_order_id);

  if _status <> 'draft' then
    if tg_op = 'INSERT' then
      insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
      values (_restaurant_id, _order_id, 'item_added',
              jsonb_build_object('item_name', new.item_name, 'unit_price', new.unit_price, 'quantity', new.quantity),
              auth.uid());
    elsif tg_op = 'DELETE' then
      insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
      values (_restaurant_id, _order_id, 'item_removed',
              jsonb_build_object('item_name', old.item_name, 'unit_price', old.unit_price, 'quantity', old.quantity),
              auth.uid());
    elsif new.quantity <> old.quantity or new.notes is distinct from old.notes then
      insert into public.order_changes (restaurant_id, order_id, change_type, details, changed_by)
      values (_restaurant_id, _order_id, 'item_updated',
              jsonb_strip_nulls(jsonb_build_object('item_name', new.item_name,
                'quantity_from', old.quantity, 'quantity_to', new.quantity,
                'notes_from', old.notes, 'notes_to', new.notes)),
              auth.uid());
    end if;
  end if;
  return null;
end $$;

create or replace function public.payments_prepare()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.recorded_by := auth.uid();
  end if;
  return new;
end $$;

create or replace function public.refunds_prepare()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  _payment_amount integer;
  _already_refunded bigint;
begin
  if auth.uid() is not null then
    new.refunded_by := auth.uid();
  end if;
  select amount into _payment_amount from public.payments where id = new.payment_id for update;
  if not found then
    raise exception 'Payment not found';
  end if;
  select coalesce(sum(amount), 0) into _already_refunded from public.refunds where payment_id = new.payment_id;
  if _already_refunded + new.amount > _payment_amount then
    raise exception 'Refunds cannot exceed the amount of the payment';
  end if;
  return new;
end $$;

create or replace function public.order_money_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.recompute_order_payment_status(new.order_id);
  return null;
end $$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.profiles_guard() from public, anon, authenticated;
revoke execute on function public.recompute_order_payment_status(uuid) from public, anon, authenticated;
revoke execute on function public.orders_guard() from public, anon, authenticated;
revoke execute on function public.orders_log_change() from public, anon, authenticated;
revoke execute on function public.order_items_prepare() from public, anon, authenticated;
revoke execute on function public.order_items_after_change() from public, anon, authenticated;
revoke execute on function public.payments_prepare() from public, anon, authenticated;
revoke execute on function public.refunds_prepare() from public, anon, authenticated;
revoke execute on function public.order_money_after_insert() from public, anon, authenticated;

-- ============ Triggers ============
create trigger restaurants_set_updated_at before update on public.restaurants
  for each row execute function public.set_updated_at();
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger profiles_guard before update on public.profiles
  for each row execute function public.profiles_guard();
create trigger dining_tables_set_updated_at before update on public.dining_tables
  for each row execute function public.set_updated_at();
create trigger menu_items_set_updated_at before update on public.menu_items
  for each row execute function public.set_updated_at();

create trigger orders_guard before insert or update on public.orders
  for each row execute function public.orders_guard();
create trigger orders_set_updated_at before update on public.orders
  for each row execute function public.set_updated_at();
create trigger orders_log_change after update on public.orders
  for each row execute function public.orders_log_change();

create trigger order_items_prepare before insert or update on public.order_items
  for each row execute function public.order_items_prepare();
create trigger order_items_set_updated_at before update on public.order_items
  for each row execute function public.set_updated_at();
create trigger order_items_after_change after insert or update or delete on public.order_items
  for each row execute function public.order_items_after_change();

create trigger payments_prepare before insert on public.payments
  for each row execute function public.payments_prepare();
create trigger payments_after_insert after insert on public.payments
  for each row execute function public.order_money_after_insert();
create trigger refunds_prepare before insert on public.refunds
  for each row execute function public.refunds_prepare();
create trigger refunds_after_insert after insert on public.refunds
  for each row execute function public.order_money_after_insert();