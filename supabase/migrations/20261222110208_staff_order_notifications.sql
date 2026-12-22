-- Persist and deliver staff notifications for kitchen workflow transitions.
-- Notifications are created by trusted database triggers, never by browser inserts.

CREATE TABLE public.staff_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('order_sent_to_kitchen', 'meal_ready')),
  item_name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  table_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX staff_notifications_recipient_created_idx
  ON public.staff_notifications (recipient_id, created_at DESC);

CREATE INDEX staff_notifications_unread_idx
  ON public.staff_notifications (recipient_id, created_at DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.staff_notifications ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.staff_notifications TO authenticated;
GRANT UPDATE (read_at) ON public.staff_notifications TO authenticated;

CREATE POLICY "Staff read their own restaurant notifications"
  ON public.staff_notifications
  FOR SELECT
  TO authenticated
  USING (
    recipient_id = (SELECT auth.uid())
    AND restaurant_id = (SELECT public.current_restaurant_id())
    AND (
      (SELECT public.has_role((SELECT auth.uid()), 'waiter'))
      OR (SELECT public.has_role((SELECT auth.uid()), 'kitchen_staff'))
    )
  );

CREATE POLICY "Staff mark their own notifications as read"
  ON public.staff_notifications
  FOR UPDATE
  TO authenticated
  USING (
    recipient_id = (SELECT auth.uid())
    AND restaurant_id = (SELECT public.current_restaurant_id())
    AND read_at IS NULL
    AND (
      (SELECT public.has_role((SELECT auth.uid()), 'waiter'))
      OR (SELECT public.has_role((SELECT auth.uid()), 'kitchen_staff'))
    )
  )
  WITH CHECK (
    recipient_id = (SELECT auth.uid())
    AND restaurant_id = (SELECT public.current_restaurant_id())
    AND read_at IS NOT NULL
    AND (
      (SELECT public.has_role((SELECT auth.uid()), 'waiter'))
      OR (SELECT public.has_role((SELECT auth.uid()), 'kitchen_staff'))
    )
  );

CREATE OR REPLACE FUNCTION public.create_staff_order_item_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  _event_type text;
  _target_role public.app_role;
  _table_label text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_paid IS TRUE
       AND NEW.kitchen_status = 'submitted'::public.order_item_status THEN
      _event_type := 'order_sent_to_kitchen';
      _target_role := 'kitchen_staff'::public.app_role;
    ELSIF NEW.is_paid IS TRUE
       AND NEW.kitchen_status = 'ready'::public.order_item_status THEN
      _event_type := 'meal_ready';
      _target_role := 'waiter'::public.app_role;
    ELSE
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.is_paid IS TRUE
       AND NEW.kitchen_status = 'submitted'::public.order_item_status
       AND (
         OLD.is_paid IS DISTINCT FROM TRUE
         OR OLD.kitchen_status IS DISTINCT FROM 'submitted'::public.order_item_status
       ) THEN
      _event_type := 'order_sent_to_kitchen';
      _target_role := 'kitchen_staff'::public.app_role;
    ELSIF NEW.is_paid IS TRUE
       AND NEW.kitchen_status = 'ready'::public.order_item_status
       AND OLD.kitchen_status IS DISTINCT FROM 'ready'::public.order_item_status THEN
      _event_type := 'meal_ready';
      _target_role := 'waiter'::public.app_role;
    ELSE
      RETURN NEW;
    END IF;
  END IF;

  SELECT dt.label
    INTO _table_label
    FROM public.orders o
    LEFT JOIN public.dining_tables dt
      ON dt.id = o.dining_table_id
     AND dt.restaurant_id = o.restaurant_id
   WHERE o.id = NEW.order_id
     AND o.restaurant_id = NEW.restaurant_id;

  INSERT INTO public.staff_notifications (
    restaurant_id,
    recipient_id,
    order_id,
    order_item_id,
    event_type,
    item_name,
    quantity,
    table_label
  )
  SELECT
    NEW.restaurant_id,
    p.id,
    NEW.order_id,
    NEW.id,
    _event_type,
    NEW.item_name,
    NEW.quantity,
    _table_label
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  WHERE p.restaurant_id = NEW.restaurant_id
    AND p.is_active IS TRUE
    AND ur.role = _target_role;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_staff_order_item_notification()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER order_items_create_staff_notification
  AFTER INSERT OR UPDATE OF is_paid, kitchen_status
  ON public.order_items
  FOR EACH ROW
  EXECUTE FUNCTION public.create_staff_order_item_notification();

-- Only the recipient can receive their notification through Realtime.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_publication
     WHERE pubname = 'supabase_realtime'
  ) THEN
    RAISE EXCEPTION 'The supabase_realtime publication is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'staff_notifications'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_notifications';
  END IF;
END;
$$;

COMMENT ON TABLE public.staff_notifications IS
  'Private, recipient-scoped notifications generated from paid order-item kitchen status transitions.';
