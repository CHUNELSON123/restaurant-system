# Role, order and customer-menu acceptance tests

Run database and end-to-end checks against a disposable Supabase project first. Do not test destructive or financial workflows against production data.

## Preconditions

- Apply migrations in timestamp order.
- Use one Owner, one Waiter, and one Kitchen Staff account linked to the same restaurant.
- Create at least two active dining tables and at least three menu items with photos, descriptions and prices.
- Ensure one menu item is inactive and another is active but unavailable.
- Add a valid photo URL to at least two menu items; Kitchen Staff should see those photos only for paid/released queue items.
- Keep the service-role key server-side only.

## Role boundaries

1. **Owner**
   - Owner can open Dashboard, Orders, Payments/Refunds, Reports, Tables, Menu and Staff.
   - Owner cannot open the Kitchen workspace.
   - Owner can view and filter all restaurant orders and inspect order items, payment history and order-change history.
   - Owner cannot create an order, add/remove/change order items, confirm a payment, mark meals served, or update kitchen preparation statuses.
   - Owner can cancel an order only after it has received payment; cancellation requires a reason.
   - Owner can record a refund separately after money has actually been returned externally.

2. **Waiter**
   - Waiter can open Dashboard, Orders and Available Menu. The menu is read-only for management controls but supports meal selection and order-basket creation.
   - Waiter cannot open Payments ledger/refund management, Tables management, Staff management or Kitchen workspace.
   - Waiter can create dine-in orders, select an existing active table, review meals and quantities, and edit/cancel unpaid orders.
   - Waiter can confirm external Cash, MTN Mobile Money or Orange Money payments. The payment record identifies the Waiter and uses one method/provider for the order and its additions.
   - Waiter can add meals to a paid order, confirm the additional payment using the original payment method, and see that the new item stays out of the kitchen until paid.
   - Waiter can reduce/remove paid unserved items, see the order-change audit/refund-review flag, and serve only items marked Ready.
   - Waiter cannot cancel a paid/partially paid order or issue refunds.

3. **Kitchen Staff**
   - Kitchen Staff can open only Dashboard and Kitchen.
   - Kitchen Staff cannot open Orders, Menu, Payments, Tables or Staff.
   - Kitchen sees only paid/released items submitted for preparation, with meal name, quantity, table and instructions. Kitchen does not see unpaid items or payment data.
   - Kitchen cards display the linked menu photo when available; a missing or broken photo must fall back to a neutral placeholder. Kitchen Staff can read menu photos only for meals linked to paid/released queue items.
   - Incoming queue contains Submitted items; Preparing queue contains Preparing and Issue Reported items; Ready queue contains Ready items.
   - Kitchen Staff can move Submitted → Preparing → Ready, and report an issue with a required note.
   - Kitchen Staff cannot create/delete items, change price/name/quantity/order, or mark items served.

## Customer selection on the Waiter's device

4. **Customer-assisted menu selection**
   - Waiter signs in and opens Available Menu. The customer can browse active and available meals, read descriptions, see prices/photos, add or reduce quantities and view a running basket total on the Waiter's device.
   - The Waiter reviews the selection, chooses an active table, optionally adds order notes and creates the order. The New Order page also retains a "Let customer choose" handover mode.
   - Customer selection stays inside the logged-in Waiter session. There is no customer login, public customer route, payment control or staff navigation.
   - The order is created and attributed to the authenticated Waiter, not the customer.

## Order and payment lifecycle

5. **Initial order payment**
   - Waiter creates an order with at least one item. The order enters Awaiting Payment.
   - Before full payment, Kitchen Staff cannot see the order items.
   - After the Waiter confirms sufficient payment, the order automatically becomes Submitted and eligible items appear in the Incoming queue. There is no separate Submit to Kitchen action.

6. **Individual preparation and serving**
   - Kitchen Staff moves each item independently from Submitted → Preparing → Ready.
   - Waiter sees individual item statuses and marks ready meals as Served when delivered.
   - Parent order becomes Served only when all active items have been served.

7. **Additional item and additional payment**
   - Waiter adds a meal to an already-paid open order.
   - The new item remains unpaid and invisible to Kitchen Staff.
   - Additional payment must reference that item's OrderChange and use the original method/provider.
   - Only after the additional payment covers the new item amount is that item released to Kitchen.

8. **Paid item changes and cancellation**
   - Waiter reduces quantity/removes a paid but unserved item. The change remains in history and flags a potential refund for Owner review.
   - Waiter cannot cancel a paid/partially paid order.
   - Owner cancellation requires a reason; original payments remain untouched and refunds remain separate records.
   - A refund may be marked completed only after the money has actually been returned externally.

## Refund lifecycle and Owner reporting

9. **Refunds and reporting**
   - Owner records a refund as Pending after deciding a refund is due; this does not reduce net recorded receipts.
   - Only after returning the money outside the app does Owner mark the refund Completed. Owner may mark an unprocessed Pending refund Rejected.
   - Completed refunds reduce net recorded receipts; Pending and Rejected refunds do not.
   - Owner Reports date filters use recorded payment dates and refund processing dates, and show Cash, MTN Mobile Money and Orange Money separately.

## Generated types and deployment

After the migration is applied to the connected Supabase project, regenerate `src/integrations/supabase/types.ts` with the Supabase CLI. Do not hand-edit generated types. Then run TypeScript, lint, tests, production build, and the scenarios above.

## Responsive layout acceptance checks

Run the UI checks at 320px, 375px, 768px, 1024px and 1440px widths, in both English and French where practical.

- No page should create horizontal overflow outside an intentionally scrollable data table.
- The workspace content should stack vertically; page sections must not sit beside one another unintentionally.
- Page titles, descriptions and primary actions should wrap or stack without clipping.
- Dialogs should remain inside the viewport, scroll internally when content is tall, and keep footer actions reachable.
- Orders, payments/refunds and staff should use readable stacked cards on phones and tablets, then use tables on large screens.
- Menu and table cards should use one column on narrow phones, two columns on medium widths and expand only when there is enough space.
- Kitchen meal cards should keep the food image, item name, quantity, table, time, notes and action buttons readable. Buttons must remain comfortably tappable.
- Customer meal selection should allow browsing, quantities, basket review and completion without horizontal scrolling.
- Verify all three employee roles separately; layout changes must not expose navigation or actions from another role.
