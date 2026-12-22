-- Add explicit refund lifecycle states and payment status values.
-- Existing refunds are treated as Pending because the previous schema did not
-- record whether money had actually been returned externally.

ALTER TYPE public.payment_status
  ADD VALUE IF NOT EXISTS 'refund_pending' AFTER 'paid';

ALTER TYPE public.payment_status
  ADD VALUE IF NOT EXISTS 'partially_refunded' AFTER 'refund_pending';

DO $$
BEGIN
  CREATE TYPE public.refund_status AS ENUM ('pending', 'completed', 'rejected');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS status public.refund_status NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS processed_at timestamptz,
  ADD COLUMN IF NOT EXISTS processed_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.refunds
  DROP CONSTRAINT IF EXISTS refunds_processing_state_check;

ALTER TABLE public.refunds
  ADD CONSTRAINT refunds_processing_state_check
  CHECK (
    (status = 'pending' AND processed_at IS NULL AND processed_by IS NULL)
    OR
    (status IN ('completed', 'rejected') AND processed_at IS NOT NULL AND processed_by IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS refunds_restaurant_status_created_idx
  ON public.refunds (restaurant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS refunds_processed_at_idx
  ON public.refunds (restaurant_id, processed_at DESC)
  WHERE status = 'completed';

COMMENT ON COLUMN public.refunds.status IS
  'Pending until the owner confirms money was returned externally; Completed only after the return; Rejected when not payable.';
COMMENT ON COLUMN public.refunds.processed_at IS
  'Time an owner marked the refund Completed or Rejected.';
COMMENT ON COLUMN public.refunds.processed_by IS
  'Owner who finalized the refund status.';
