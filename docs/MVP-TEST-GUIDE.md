# Restaurant Sales & Order Management System — MVP Test Guide

Use a disposable Supabase project or local database for the first full test. Do not use live customer orders or real payments while validating cancellation/refund behavior.

## 1. Test setup

1. Apply all migrations in timestamp order. For a local Supabase stack, run:
   ```sh
   supabase start
   supabase db reset --local
   ```
2. Configure the server environment variables required by staff creation: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Keep the service-role key server-side only.
3. Sign in as the existing Owner for the test restaurant.
4. In **Tables**, create at least two active tables and one inactive table.
5. In **Menu**, create at least three meals with whole-number XAF prices, descriptions and image URLs. Also create one inactive meal and one active-but-unavailable meal.
6. In **Staff**, create one Waiter and one Kitchen Staff account. Use separate browser profiles or private windows so each employee stays signed in independently.

Before testing a live project, back it up and apply migrations through the reviewed release process. Do not paste service-role keys into browser code, chat, screenshots or issue reports. The refund migration sets pre-existing refund rows to Pending because the old schema could not tell whether the money had actually been returned. The Owner must review those legacy rows and only mark a row Completed when the external return is known to have happened.

## 2. Owner tests

- [ ] Owner can sign in and sees Dashboard, Orders, Payments, Reports, Tables, Menu and Staff.
- [ ] Owner can add/edit meals, update prices, set Active/Inactive and Available/Unavailable, and manage image URLs.
- [ ] Only meals that are both Active and Available appear in the Waiter's menu.
- [ ] Owner can create Waiter and Kitchen Staff accounts and deactivate either account.
- [ ] A deactivated employee cannot start a new session.
- [ ] Owner can view order items, payment history, order-change history and the employee responsible for each recorded action.
- [ ] Owner cannot create or edit orders, confirm customer payments, serve meals or update Kitchen statuses.
- [ ] Owner can cancel a paid/partially-paid open order only after entering a reason. A served order cannot be cancelled.
- [ ] Owner can record a Pending refund. It does not reduce net receipts yet.
- [ ] Only after returning the money outside the app, Owner can mark the refund Completed. A refund can also be Rejected.
- [ ] Reports date filters update recorded payments, completed refunds, net receipts, payment-method totals, served/cancelled order counts and paid-item summary.

## 3. Waiter tests — menu and initial order

- [ ] Waiter sees Dashboard, Orders and Available Menu; no Payments ledger, Reports, Tables administration, Staff administration or Kitchen workspace.
- [ ] Available Menu shows only active and available meals, including meal photos where present.
- [ ] Select meals with the customer on the Available Menu, adjust quantities, and review the running basket total.
- [ ] Select an active dining table, optionally add order notes, and create the order.
- [ ] Repeat using **New Order** and the customer-assisted selection mode.
- [ ] Each order is attributed to the signed-in Waiter and has a table.
- [ ] Order items retain the meal name and unit-price snapshots even after the Owner changes the menu price.
- [ ] Attempt to add an inactive/unavailable meal or an inactive table. The database must reject it.
- [ ] Attempt to create an empty order or enter a fractional/zero/negative quantity. The app must block it.
- [ ] Verify the order is created atomically: a failed item insert must not leave behind a partial Draft order.

## 4. Waiter tests — payment and kitchen release

- [ ] Open an order Awaiting Payment. Record Cash and verify the amount, method, Waiter and time.
- [ ] Repeat on a separate order with MTN Mobile Money, then Orange Money. Enter a reference when available.
- [ ] Try to confirm payment with an amount greater than the balance. It must be rejected.
- [ ] Try to use a different method/provider for a later payment on the same order. It must be rejected.
- [ ] Make a partial payment on a test order. The unpaid items must remain hidden from Kitchen Staff.
- [ ] Confirm the remaining balance. Once fully paid, eligible items automatically appear in Kitchen Incoming; there is no separate Submit to Kitchen action.
- [ ] Confirm the app describes payments as staff-recorded, not independently verified or processed.

## 5. Kitchen Staff tests

- [ ] Kitchen Staff sees only Dashboard and Kitchen. They cannot open Orders, Menu, Payments, Reports, Tables or Staff.
- [ ] Kitchen Incoming contains only paid/released Submitted meal items.
- [ ] Start Preparing on one item. It moves to Preparing, and the Waiter can see that status.
- [ ] Mark the item Ready. It appears in Ready for the Waiter to serve.
- [ ] Report an issue with a required note. The issue appears to the Waiter; resume preparation or mark it Ready afterward.
- [ ] Try to update an unpaid item, another restaurant's item, or a served/cancelled item. It must be rejected.
- [ ] Confirm kitchen cards show the menu photo when present and a neutral fallback when it is missing.

## 6. Waiter serving and paid-order changes

- [ ] Mark a Ready item Served. Confirm the order becomes Served only after all active items are Served.
- [ ] Add a meal to an already-paid open order. It must remain unpaid and invisible to Kitchen until its additional payment is confirmed.
- [ ] Confirm the additional payment. It must use the original payment method/provider and release only that change's items.
- [ ] Reduce or remove a paid, unserved item. Confirm the change history records the item/quantity and flags the possible refund for Owner review.
- [ ] Cancel an unpaid order as Waiter. The cancelled record remains visible to Owner.
- [ ] Try to cancel a paid order as Waiter. It must be rejected.

## 7. Reports and financial reconciliation

Use a known test period and calculate expected totals from the underlying records:

- Recorded payments = sum of payment records in the selected period.
- Completed refunds = sum of refunds whose status is Completed in the selected period, based on their processed time.
- Net recorded receipts = recorded payments minus Completed refunds.
- Pending and Rejected refunds do not reduce net receipts.
- Served and Cancelled orders are counted separately.
- Payment-method totals distinguish Cash, MTN Mobile Money and Orange Money.
- Paid-item summaries exclude items that were never released/paid.

Do not compare these totals with bank/mobile-money statements as though the app independently verified those transactions.

## 8. Access and responsive checks

- [ ] Sign in separately as Owner, Waiter and Kitchen Staff and verify each role's navigation and direct-route restrictions.
- [ ] Where possible, test a second restaurant and confirm the first restaurant's users cannot read or change its records.
- [ ] Test at 320px, 375px, 768px, 1024px and 1440px widths.
- [ ] Check English and French labels, dialogs, basket selection, order cards, payment/refund cards and Kitchen queues.
- [ ] Confirm no unintended horizontal page overflow, clipped actions or dialogs that cannot scroll.

## 9. MVP boundaries — do not test as features

The MVP does not include card payment processing, MTN/Orange transaction verification, customer accounts, public/QR self-ordering, inventory forecasting, supplier management, payroll, advanced accounting or multi-branch operations. The customer chooses meals with the Waiter on the Waiter's signed-in device; the Waiter remains responsible for submitting the order and confirming payment.
