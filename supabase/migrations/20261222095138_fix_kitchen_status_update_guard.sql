-- Ensure Kitchen Staff status changes use the dedicated, column-limited RPC.
-- This avoids the row trigger mistaking system-maintained row metadata for a
-- direct edit, while preserving the trigger's paid-item and transition checks.

DO $migration$
DECLARE
  _definition text;
  _old_guard text := $old_guard$if (to_jsonb(new) - 'kitchen_status' - 'kitchen_note' - 'updated_at')
       <> (to_jsonb(old) - 'kitchen_status' - 'kitchen_note' - 'updated_at') then
      raise exception 'Kitchen staff can only update the kitchen status and kitchen note';
    end if;$old_guard$;
  _new_guard text := $new_guard$if _is_kitchen_staff then
      if current_setting('app.allow_kitchen_status_update', true) is distinct from 'on' then
        raise exception 'Kitchen status updates must use the Kitchen workflow';
      end if;
    elsif (to_jsonb(new) - 'kitchen_status' - 'kitchen_note' - 'updated_at')
       <> (to_jsonb(old) - 'kitchen_status' - 'kitchen_note' - 'updated_at') then
      raise exception 'Kitchen staff can only update the kitchen status and kitchen note';
    end if;$new_guard$;
BEGIN
  _definition := pg_get_functiondef('public.order_items_prepare()'::regprocedure);

  -- pg_get_functiondef may preserve CRLF line endings from an existing deployment.
  -- Normalize before matching the SQL fragment so the guard is portable.
  _definition := replace(_definition, E'\r\n', E'\n');

  IF position(_old_guard IN _definition) = 0 THEN
    RAISE EXCEPTION 'Could not find the expected kitchen update guard in public.order_items_prepare(); refusing to alter an unknown trigger definition';
  END IF;

  EXECUTE replace(_definition, _old_guard, _new_guard);
END
$migration$;

-- The RPC is the only entry point available to Kitchen Staff. Its update
-- statement changes only kitchen_status and, when reporting an issue,
-- kitchen_note. The trigger continues to validate role, payment and transition.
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
DECLARE
  _previous_setting text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'kitchen_staff') THEN
    RAISE EXCEPTION 'Kitchen staff role required';
  END IF;

  IF _status = 'issue_reported' AND length(btrim(coalesce(_kitchen_note, ''))) = 0 THEN
    RAISE EXCEPTION 'A kitchen note is required when reporting an issue';
  END IF;

  _previous_setting := current_setting('app.allow_kitchen_status_update', true);
  PERFORM set_config('app.allow_kitchen_status_update', 'on', true);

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
    PERFORM set_config('app.allow_kitchen_status_update', coalesce(_previous_setting, 'off'), true);
    RAISE EXCEPTION 'Paid kitchen item not found in your restaurant';
  END IF;

  PERFORM set_config('app.allow_kitchen_status_update', coalesce(_previous_setting, 'off'), true);
END
$$;

REVOKE EXECUTE ON FUNCTION public.set_order_item_kitchen_status(uuid, public.order_item_status, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_order_item_kitchen_status(uuid, public.order_item_status, text)
  TO authenticated, service_role;
