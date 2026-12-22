# MVP status and release checklist

## Implemented in the repository

- [x] Supabase schema, employee roles and restaurant-scoped Row Level Security.
- [x] Employee sign-in, role-specific navigation and server-side staff creation.
- [x] Owner-only menu, table and staff management.
- [x] Separate meal Active/Inactive and Available/Unavailable controls.
- [x] Waiter Available Menu with customer-assisted meal selection, quantities, basket total, table choice and order review.
- [x] Atomic Waiter-only order creation in the database. Order, item snapshots and Awaiting Payment transition succeed or roll back together.
- [x] Active-table and active/available-menu validation enforced by database logic.
- [x] Payment confirmation by the Waiter for Cash, MTN Mobile Money or Orange Money; method/provider consistency enforced.
- [x] Kitchen submission only after eligible items are fully paid.
- [x] Kitchen queues, per-item status transitions and issue reporting through a dedicated RPC.
- [x] Waiter serving of individual Ready items; parent order status derived from item statuses.
- [x] Paid-order additions with separate payment and kitchen release after the additional amount is confirmed.
- [x] Paid-item reductions/removals recorded in order-change history.
- [x] Owner cancellation of paid/partially paid open orders with a required reason.
- [x] Refund Pending/Completed/Rejected lifecycle; only Completed refunds reduce net recorded receipts.
- [x] Owner payment/refund ledger and date-filtered Reports page.
- [x] Order/payment audit attribution displayed in order details.
- [x] English and French labels for the workflows and reports.
- [x] Responsive role-based screens and mobile card layouts.
- [x] MVP test guide and repository setup/deployment documentation.

## Release gates still required

These are not safe to claim complete from code review alone:

- [ ] Review and merge this MVP completion PR.
- [ ] Back up the connected Supabase project and apply the new migrations.
- [ ] Regenerate Supabase types from the connected schema using the Supabase CLI.
- [ ] Confirm the server deployment has `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and a server-only `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] Confirm the first restaurant and Owner account are provisioned and public sign-ups are disabled.
- [ ] Create separate Owner, Waiter and Kitchen Staff test accounts.
- [ ] Run every scenario in `docs/MVP-TEST-GUIDE.md` against the migrated project.
- [ ] Specifically verify Kitchen Submitted → Preparing → Ready and issue recovery with a real Kitchen Staff session.
- [ ] Test second-restaurant isolation and direct-route/RLS restrictions.
- [ ] Complete a real phone/tablet/desktop review before the restaurant pilot.

## Payment boundary

The application records staff-confirmed payments received outside the app. It does not initiate or independently verify Cash, MTN Mobile Money or Orange Money transactions. Refunds are separate records: Pending means not yet confirmed as returned; Completed means the Owner has confirmed the external return; Rejected does not reduce net recorded receipts.

## Customer-selection boundary

The customer chooses meals with the Waiter using the Waiter's authenticated device session. The Waiter selects the table, reviews the basket and creates the order. No customer account, public customer ordering route, QR ordering or customer payment control is provided.

## Explicitly outside this MVP

Payment gateway integration, independent mobile-money verification, customer accounts, public/QR ordering, automatic inventory/stock forecasting, supplier management, payroll, advanced accounting and multi-branch management.
