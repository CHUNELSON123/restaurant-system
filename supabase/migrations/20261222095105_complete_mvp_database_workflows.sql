-- Complete the MVP's core transaction workflows.
-- All financial actions remain records of transactions handled outside the app.

-- ---------------------------------------------------------------------------
-- One atomic, waiter-only order creation operation.
-- The order, its item snapshots and Awaiting Payment transition commit or fail
-- together. This prevents half-created draft orders when an item insert fails.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_waiter_order(
  _dining_table_id uuid,
  _notes text,
  _items jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _restaurant_id uuid;
  _order_id uuid;
  _line jsonb;
  _menu_item_id uuid;
  _quantity integer;
  _line_notes text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in as a Waiter to create an order';
  END IF;

  IF NOT public.has_role(auth.uid(), 'waiter') THEN
    RAISE EXCEPTION 'Only Waiters can create orders';
  END IF;

  _restaurant_id := public.current_restaurant_id();
  IF _restaurant_id IS NULL THEN
    RAISE EXCEPTION 'Your employee account is inactive or not linked to a restaurant';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.dining_tables
     WHERE id = _dining_table_id
       AND restaurant_id = _restaurant_id
       AND is_active
  ) THEN
    RAISE EXCEPTION 'Select an active dining table';
  END IF;

  IF _items IS NULL
     OR jsonb_typeof(_items) <> 'array'
     OR jsonb_array_length(_items) = 0
     OR jsonb_array_length(_items) > 50 THEN
    RAISE EXCEPTION 'An order must contain between 1 and 50 meal lines';
  END IF;

  INSERT INTO public.orders (
    restaurant_id,
    dining_table_id,
    created_by,
    notes
  )
  VALUES (
    _restaurant_id,
    _dining_table_id,
    auth.uid(),
    NULLIF(left(btrim(coalesce(_notes, '')), 500), '')
  )
  RETURNING id INTO _order_id;

  FOR _line IN SELECT value FROM jsonb_array_elements(_items)
  LOOP
    IF jsonb_typeof(_line) <> 'object'
       OR jsonb_typeof(_line -> 'menu_item_id') <> 'string'
       OR jsonb_typeof(_line -> 'quantity') <> 'number'
       OR (_line ->> 'quantity') !~ '^[1-9][0-9]*$' THEN
      RAISE EXCEPTION 'Each meal must have a valid menu item and whole-number quantity';
    END IF;

    _menu_item_id := (_line ->> 'menu_item_id')::uuid;
    _quantity := (_line ->> 'quantity')::integer;
    _line_notes := NULLIF(left(btrim(coalesce(_line ->> 'notes', '')), 500), '');

    IF _quantity < 1 OR _quantity > 99 THEN
      RAISE EXCEPTION 'Meal quantity must be between 1 and 99';
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM public.menu_items
       WHERE id = _menu_item_id
         AND restaurant_id = _restaurant_id
         AND is_active
         AND is_available
    ) THEN
      RAISE EXCEPTION 'A selected meal is no longer active or available. Review the menu and try again';
    END IF;

    INSERT INTO public.order_items (
      order_id,
      restaurant_id,
      menu_item_id,
      quantity,
      notes
    )
    VALUES (
      _order_id,
      _restaurant_id,
      _menu_item_id,
      _quantity,
      _line_notes
    );
  END LOOP;

  UPDATE public.orders
     SET status = 'awaiting_payment'
   WHERE id = _order_id
     AND restaurant_id = _restaurant_id;

  RETURN _order_id;
END
$$;

REVOKE EXECUTE ON FUNCTION public.create_waiter_order(uuid, text, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(uuid, text, jsonb)
  TO authenticated, service_role;

-- Prevent clients from bypassing the atomic order-creation RPC and leaving
-- incomplete Draft rows or orders without a valid active table.
REVOKE INSERT ON public.orders FROM authenticated;
DROP POLICY IF EXISTS "Waiters create orders" ON public.orders;

-- ---------------------------------------------------------------------------
-- Recalculate order payment state using completed refunds only.
-- Pending refunds reserve refundable balance but do not reduce recorded net
-- receipts or change the order's paid state.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recompute_order_payment_status(_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _paid bigint;
  _refunded bigint;
  _pending_refunds bigint;
  _total bigint;
  _initial_total bigint;
  _initial_paid bigint;
  _initial_refunded bigint;
  _change record;
  _change_total bigint;
  _change_paid bigint;
  _change_refunded bigint;
  _previous_setting text;
BEGIN
  SELECT total_amount
    INTO _total
    FROM public.orders
   WHERE id = _order_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT coalesce(sum(amount), 0) INTO _paid
    FROM public.payments
   WHERE order_id = _order_id;

  SELECT
    coalesce(sum(amount) FILTER (WHERE status = 'completed'), 0),
    coalesce(sum(amount) FILTER (WHERE status = 'pending'), 0)
    INTO _refunded, _pending_refunds
    FROM public.refunds
   WHERE order_id = _order_id;

  SELECT coalesce(sum(line_total), 0) INTO _initial_total
    FROM public.order_items
   WHERE order_id = _order_id
     AND order_change_id IS NULL
     AND kitchen_status <> 'cancelled';

  SELECT coalesce(sum(amount), 0) INTO _initial_paid
    FROM public.payments
   WHERE order_id = _order_id
     AND order_change_id IS NULL;

  SELECT coalesce(sum(r.amount), 0) INTO _initial_refunded
    FROM public.refunds r
    JOIN public.payments p ON p.id = r.payment_id
   WHERE p.order_id = _order_id
     AND p.order_change_id IS NULL
     AND r.status = 'completed';

  _previous_setting := current_setting('app.allow_order_status_recompute', true);
  PERFORM set_config('app.allow_order_status_recompute', 'on', true);

  UPDATE public.orders
     SET payment_status = (
       CASE
         WHEN _paid = 0 THEN 'unpaid'
         WHEN _pending_refunds > 0 THEN 'refund_pending'
         WHEN _refunded >= _paid THEN 'refunded'
         WHEN _refunded > 0 THEN 'partially_refunded'
         WHEN _paid - _refunded >= _total THEN 'paid'
         ELSE 'partially_paid'
       END
     )::public.payment_status,
     status = CASE
       WHEN status = 'awaiting_payment'
        AND _initial_total > 0
        AND _initial_paid - _initial_refunded >= _initial_total
       THEN 'submitted'::public.order_status
       ELSE status
     END,
     submitted_at = CASE
       WHEN status = 'awaiting_payment'
        AND _initial_total > 0
        AND _initial_paid - _initial_refunded >= _initial_total
       THEN coalesce(submitted_at, now())
       ELSE submitted_at
     END
   WHERE id = _order_id;

  PERFORM set_config(
    'app.allow_order_status_recompute',
    coalesce(_previous_setting, 'off'),
    true
  );

  IF _initial_total > 0
     AND _initial_paid - _initial_refunded >= _initial_total THEN
    UPDATE public.order_items
       SET is_paid = true,
           kitchen_status = 'submitted'
     WHERE order_id = _order_id
       AND order_change_id IS NULL
       AND NOT is_paid
       AND kitchen_status = 'awaiting_payment';
  END IF;

  FOR _change IN
    SELECT DISTINCT order_change_id
      FROM public.order_items
     WHERE order_id = _order_id
       AND order_change_id IS NOT NULL
       AND NOT is_paid
  LOOP
    SELECT coalesce(sum(line_total), 0) INTO _change_total
      FROM public.order_items
     WHERE order_id = _order_id
       AND order_change_id = _change.order_change_id
       AND kitchen_status <> 'cancelled';

    SELECT coalesce(sum(amount), 0) INTO _change_paid
      FROM public.payments
     WHERE order_id = _order_id
       AND order_change_id = _change.order_change_id;

    SELECT coalesce(sum(r.amount), 0) INTO _change_refunded
      FROM public.refunds r
      JOIN public.payments p ON p.id = r.payment_id
     WHERE p.order_id = _order_id
       AND p.order_change_id = _change.order_change_id
       AND r.status = 'completed';

    IF _change_total > 0
       AND _change_paid - _change_refunded >= _change_total THEN
      UPDATE public.order_items
         SET is_paid = true,
             kitchen_status = 'submitted'
       WHERE order_id = _order_id
         AND order_change_id = _change.order_change_id
         AND NOT is_paid
         AND kitchen_status = 'awaiting_payment';
    END IF;
  END LOOP;

  PERFORM public.recompute_order_workflow_status(_order_id);
END
$$;

-- Keep payment over-collection checks consistent with completed refunds.
CREATE OR REPLACE FUNCTION public.payments_prepare()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _order public.orders%rowtype;
  _paid bigint;
  _refunded bigint;
  _initial_total bigint;
  _initial_paid bigint;
  _initial_refunded bigint;
  _change_total bigint;
  _change_paid bigint;
  _change_refunded bigint;
BEGIN
  SELECT * INTO _order
    FROM public.orders
   WHERE id = new.order_id
     AND restaurant_id = new.restaurant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found in this restaurant';
  END IF;

  IF new.method NOT IN ('cash', 'mobile_money') THEN
    RAISE EXCEPTION 'Only Cash, MTN Mobile Money, and Orange Money are supported';
  END IF;

  IF new.method = 'mobile_money' THEN
    IF new.mobile_money_provider IS NULL
       OR new.mobile_money_provider NOT IN ('mtn', 'orange') THEN
      RAISE EXCEPTION 'Select MTN or Orange Money for a mobile money payment';
    END IF;
  ELSIF new.mobile_money_provider IS NOT NULL THEN
    RAISE EXCEPTION 'A mobile money provider can only be set for mobile money payments';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.payments p
     WHERE p.order_id = new.order_id
       AND (
         p.method <> new.method
         OR (new.method = 'mobile_money' AND p.mobile_money_provider IS DISTINCT FROM new.mobile_money_provider)
       )
  ) THEN
    RAISE EXCEPTION 'Use the original payment method and provider for this order';
  END IF;

  IF new.order_change_id IS NULL THEN
    IF _order.status <> 'awaiting_payment' THEN
      RAISE EXCEPTION 'Initial payments can only be recorded for orders awaiting payment';
    END IF;

    SELECT coalesce(sum(line_total), 0) INTO _initial_total
      FROM public.order_items
     WHERE order_id = new.order_id
       AND order_change_id IS NULL
       AND kitchen_status <> 'cancelled';

    SELECT coalesce(sum(amount), 0) INTO _initial_paid
      FROM public.payments
     WHERE order_id = new.order_id
       AND order_change_id IS NULL;

    SELECT coalesce(sum(r.amount), 0) INTO _initial_refunded
      FROM public.refunds r
      JOIN public.payments p ON p.id = r.payment_id
     WHERE p.order_id = new.order_id
       AND p.order_change_id IS NULL
       AND r.status = 'completed';

    IF _initial_total <= 0 THEN
      RAISE EXCEPTION 'An order must have items before payment';
    END IF;
    IF _initial_paid - _initial_refunded + new.amount > _initial_total THEN
      RAISE EXCEPTION 'Initial payment exceeds the remaining order balance';
    END IF;
  ELSE
    IF _order.status NOT IN ('submitted', 'preparing', 'ready') THEN
      RAISE EXCEPTION 'Additional item payments require an open order already sent to the kitchen';
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM public.order_changes c
       WHERE c.id = new.order_change_id
         AND c.order_id = new.order_id
         AND c.restaurant_id = new.restaurant_id
         AND c.change_type = 'item_added'
    ) THEN
      RAISE EXCEPTION 'Additional payment must reference an item addition for this order';
    END IF;

    SELECT coalesce(sum(line_total), 0) INTO _change_total
      FROM public.order_items
     WHERE order_id = new.order_id
       AND order_change_id = new.order_change_id
       AND kitchen_status <> 'cancelled';

    SELECT coalesce(sum(amount), 0) INTO _change_paid
      FROM public.payments
     WHERE order_id = new.order_id
       AND order_change_id = new.order_change_id;

    SELECT coalesce(sum(r.amount), 0) INTO _change_refunded
      FROM public.refunds r
      JOIN public.payments p ON p.id = r.payment_id
     WHERE p.order_id = new.order_id
       AND p.order_change_id = new.order_change_id
       AND r.status = 'completed';

    IF _change_total <= 0 THEN
      RAISE EXCEPTION 'There are no active items awaiting payment for this change';
    END IF;
    IF _change_paid - _change_refunded + new.amount > _change_total THEN
      RAISE EXCEPTION 'Additional payment exceeds the amount of the added items';
    END IF;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    new.recorded_by := auth.uid();
  END IF;
  RETURN new;
END
$$;

-- Refund records are append-only: an Owner first records a Pending refund,
-- then marks it Completed only after the money has actually been returned.
CREATE OR REPLACE FUNCTION public.refunds_prepare()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _payment_amount bigint;
  _reserved_amount bigint;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT public.has_role(auth.uid(), 'owner') THEN
      RAISE EXCEPTION 'Only the Owner can record refunds';
    END IF;
    IF new.refunded_by <> auth.uid() THEN
      RAISE EXCEPTION 'The refund must be attributed to the signed-in Owner';
    END IF;
  END IF;

  SELECT amount INTO _payment_amount
    FROM public.payments
   WHERE id = new.payment_id
     AND order_id = new.order_id
     AND restaurant_id = new.restaurant_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The refund must reference a payment from this order';
  END IF;

  SELECT coalesce(sum(amount), 0) INTO _reserved_amount
    FROM public.refunds
   WHERE payment_id = new.payment_id
     AND status IN ('pending', 'completed');

  IF new.amount <= 0 OR _reserved_amount + new.amount > _payment_amount THEN
    RAISE EXCEPTION 'Refund amount exceeds the remaining refundable payment balance';
  END IF;

  new.status := 'pending';
  new.processed_at := NULL;
  new.processed_by := NULL;
  RETURN new;
END
$$;

CREATE OR REPLACE FUNCTION public.refunds_update_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'owner') THEN
    RAISE EXCEPTION 'Only the Owner can finalize refunds';
  END IF;

  IF old.status <> 'pending' OR new.status NOT IN ('completed', 'rejected') THEN
    RAISE EXCEPTION 'Only Pending refunds can be marked Completed or Rejected';
  END IF;

  IF (to_jsonb(new) - ARRAY['status', 'processed_at', 'processed_by'])
     IS DISTINCT FROM
     (to_jsonb(old) - ARRAY['status', 'processed_at', 'processed_by']) THEN
    RAISE EXCEPTION 'Refund details are immutable; only its final status can change';
  END IF;

  new.processed_at := now();
  new.processed_by := auth.uid();
  RETURN new;
END
$$;

CREATE OR REPLACE FUNCTION public.refunds_after_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR new.status IS DISTINCT FROM old.status THEN
    PERFORM public.recompute_order_payment_status(new.order_id);
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS refunds_prepare ON public.refunds;
CREATE TRIGGER refunds_prepare
BEFORE INSERT ON public.refunds
FOR EACH ROW EXECUTE FUNCTION public.refunds_prepare();

DROP TRIGGER IF EXISTS refunds_update_guard ON public.refunds;
CREATE TRIGGER refunds_update_guard
BEFORE UPDATE ON public.refunds
FOR EACH ROW EXECUTE FUNCTION public.refunds_update_guard();

DROP TRIGGER IF EXISTS refunds_after_status_change ON public.refunds;
CREATE TRIGGER refunds_after_status_change
AFTER INSERT OR UPDATE OF status ON public.refunds
FOR EACH ROW EXECUTE FUNCTION public.refunds_after_status_change();

-- Recompute existing orders once so legacy refund rows (now Pending) do not
-- continue to be counted as completed refunds.
SELECT public.recompute_order_payment_status(o.id)
  FROM public.orders o
  JOIN (SELECT DISTINCT order_id FROM public.refunds) r
    ON r.order_id = o.id;

GRANT UPDATE ON public.refunds TO authenticated;
DROP POLICY IF EXISTS "Owners finalize pending refunds" ON public.refunds;
CREATE POLICY "Owners finalize pending refunds"
  ON public.refunds FOR UPDATE TO authenticated
  USING (
    restaurant_id = (SELECT public.current_restaurant_id())
    AND (SELECT public.has_role((SELECT auth.uid()), 'owner'))
    AND status = 'pending'
  )
  WITH CHECK (
    restaurant_id = (SELECT public.current_restaurant_id())
    AND (SELECT public.has_role((SELECT auth.uid()), 'owner'))
    AND status IN ('completed', 'rejected')
    AND processed_by = (SELECT auth.uid())
    AND processed_at IS NOT NULL
  );

-- Reapply the kitchen transition RPC and its grants so deployed projects are
-- guaranteed to have the exact signature consumed by the Kitchen screen.
CREATE OR REPLACE FUNCTION public.set_order_item_kitchen_status(
  _order_item_id uuid,
  _status public.order_item_status,
  _kitchen_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'kitchen_staff') THEN
    RAISE EXCEPTION 'Kitchen staff role required';
  END IF;

  IF _status = 'issue_reported' AND length(btrim(coalesce(_kitchen_note, ''))) = 0 THEN
    RAISE EXCEPTION 'A kitchen note is required when reporting an issue';
  END IF;

  UPDATE public.order_items
     SET kitchen_status = _status,
         kitchen_note = CASE
           WHEN _status = 'issue_reported' THEN NULLIF(btrim(_kitchen_note), '')
           ELSE kitchen_note
         END
   WHERE id = _order_item_id
     AND restaurant_id = public.current_restaurant_id()
     AND is_paid = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paid kitchen item not found in your restaurant';
  END IF;
END
$$;

REVOKE EXECUTE ON FUNCTION public.create_waiter_order(uuid, text, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_waiter_order(uuid, text, jsonb)
  TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.refunds_prepare()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refunds_update_guard()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refunds_after_status_change()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.set_order_item_kitchen_status(uuid, public.order_item_status, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_order_item_kitchen_status(uuid, public.order_item_status, text)
  TO authenticated, service_role;
