# Roadmap

## Implemented in the repository

- [x] Supabase schema, staff roles and restaurant-scoped row-level security
- [x] Employee sign-in, protected routes and role-specific navigation
- [x] Owner-only staff management, tables and menu administration
- [x] Waiter order workflow, payment confirmation, item changes and serving
- [x] Waiter read-only Available Menu, showing only active and available meals
- [x] Customer-assisted meal selection mode inside the signed-in Waiter's device session
- [x] Kitchen Staff-only workspace with Incoming, Preparing and Ready queues
- [x] Per-item preparation status and issue reporting
- [x] Owner order monitoring and paid/partially-paid order cancellation
- [x] Owner payment/refund ledger and date-filtered sales reports
- [x] English/French translations for the updated workflows
- [x] Role-specific UI and database write restrictions added in migration 20261221140000
- [x] Supabase migration history applied successfully in a disposable local Supabase CI database
- [x] TypeScript, lint, navigation tests and production build pass on the role-workflow branch

## Remaining before the demo is ready

- [ ] Review and merge the role-workflow/customer-menu pull request.
- [ ] Back up the connected demo Supabase project, then apply the new role/menu migration.
- [ ] Regenerate `src/integrations/supabase/types.ts` from the connected demo Supabase schema; do not hand-edit generated types.
- [ ] Create/verify the first restaurant and Owner account in Supabase.
- [ ] Disable public sign-ups in Supabase Auth settings.
- [ ] Create separate Owner, Waiter and Kitchen Staff accounts.
- [ ] Test Owner read-only order monitoring, paid-order cancellation and refund handling.
- [ ] Test Waiter order entry, customer handover mode, payment confirmation, paid-order changes and serving.
- [ ] Test Kitchen Staff incoming/preparing/ready queues and issue reporting.
- [ ] Verify RLS boundaries and end-to-end behavior with all three roles.
- [ ] Complete browser/mobile usability review and demo data setup.

## Customer handover boundary

Customer selection is a guest mode inside the Waiter's authenticated session. The customer chooses meals on the Waiter's device, then hands it back. The Waiter selects the table, reviews the basket and finalizes the order. There is no customer account, public customer ordering route or customer payment confirmation.

## Payment boundary

The application records payments confirmed by staff after receiving Cash, MTN Mobile Money or Orange Money outside the app. It does not initiate or independently verify those transactions. Refunds are recorded separately only after money is returned externally.
