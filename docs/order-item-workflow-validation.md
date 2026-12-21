# Order item workflow migration validation

Run these checks against a disposable Supabase project first. Do not test destructive or financial workflows against production data.

## Preconditions

- Apply migrations in timestamp order.
- Use one Owner, one Waiter, and one Kitchen Staff account linked to the same restaurant.
- Create two active dining tables and at least three available menu items.
- Keep the service-role key server-side only.

## Manual acceptance scenarios

1. **Initial order payment**
   - Waiter creates a draft order with two menu items.
   - Move the order to Awaiting Payment.
   - Record a partial external payment. Confirm the order remains Awaiting Payment and Kitchen Staff cannot see its items.
   - Record the remaining payment. Confirm the order automatically becomes Submitted and both original items are released to the kitchen.

2. **Individual preparation**
   - Kitchen Staff moves one item Submitted → Preparing → Ready.
   - Leave the second item Submitted.
   - Confirm the parent order remains Submitted while one item is still submitted and the UI shows the two different item statuses.
   - Waiter serves the Ready item. Confirm the other item remains active.

3. **Additional item and additional payment**
   - Add another meal to an already-paid order.
   - Confirm the new item has is_paid=false and kitchen_status=awaiting_payment.
   - Confirm Kitchen Staff cannot read it.
   - Record a payment linked to that item's order_change_id.
   - Confirm only that item becomes paid and Submitted.
   - Confirm the original items retain their existing statuses.

4. **Partial and excess additional payments**
   - Record a payment smaller than the added item total; the item remains hidden.
   - Attempt an additional payment greater than the outstanding amount; the database must reject it.
   - Complete the remaining amount; the added item is released.

5. **Remove or reduce paid items**
   - Waiter reduces the quantity of a paid, unserved item.
   - Confirm the order-change history records old/new quantities and a refund amount requiring Owner review.
   - Waiter cancels a paid, unserved item.
   - Confirm the item remains in history, is excluded from the current order total, and creates a refund-review record.
   - Confirm a served item cannot be removed or reopened.

6. **Kitchen permissions**
   - Kitchen Staff cannot read unpaid items.
   - Kitchen Staff cannot change quantity, price snapshot, order ID, payment release, or parent order status.
   - Kitchen Staff cannot transition an item directly from Submitted to Ready.
   - Kitchen Staff must include a note when setting Issue Reported.
   - Kitchen Staff can only update items belonging to their own restaurant.

7. **Cancellation**
   - Attempt to cancel an order with a blank reason; the database must reject it.
   - Waiter can cancel an unpaid order with a reason.
   - Waiter cannot cancel an order with payments.
   - Owner can cancel a paid order with a reason; payment rows remain untouched and item rows remain as cancelled history.

8. **Refunds**
   - Owner records a refund only after external money has been returned.
   - A refund cannot exceed the remaining refundable amount of its original payment.
   - Payment and refund records remain separate.

## Generated types and execution

After the migration is applied, regenerate src/integrations/supabase/types.ts using the Supabase CLI for the connected project. Do not hand-edit this generated file. Then run TypeScript, lint, tests, build, and the scenarios above.
