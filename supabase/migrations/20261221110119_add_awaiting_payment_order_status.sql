-- Add the payment-waiting state before defining functions that use it.
-- Keep this in its own migration because PostgreSQL does not allow a newly-added
-- enum value to be used until the ALTER TYPE transaction has committed.
alter type public.order_status
  add value if not exists 'awaiting_payment' after 'draft';
