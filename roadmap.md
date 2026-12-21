# Roadmap

## Implemented in the repository

- [x] Database schema, staff roles and row-level access policies
- [x] Staff sign-in, protected routes and role-based navigation
- [x] Owner staff management (create, activate and deactivate Waiter/Kitchen Staff accounts)
- [x] English/French language switch
- [x] Role-aware dashboard metrics
- [x] Payment and refund ledger, plus sales reports
- [x] Per-item kitchen workflow schema, additional-payment linkage and RLS
- [x] Supabase migration history applied successfully in a disposable local Supabase CI database
- [x] Waiter order creation, external payment recording, item changes and cancellation (PR #6)
- [x] Kitchen queue with individual item preparation states and issue reporting (PR #6)

## Remaining before the demo is ready

- [ ] Merge PR #6 after review.
- [ ] Back up the connected demo Supabase project, then apply the merged migrations to that project.
- [ ] Regenerate `src/integrations/supabase/types.ts` from the connected demo Supabase schema; do not hand-edit generated types.
- [ ] Create the first restaurant and Owner account in Supabase.
- [ ] Disable public sign-ups in Supabase Auth settings.
- [ ] Create separate Owner, Waiter and Kitchen Staff accounts.
- [ ] Run the acceptance scenarios in `docs/order-item-workflow-validation.md` against the demo project.
- [ ] Verify RLS boundaries and end-to-end flows with all three roles.
- [ ] Complete browser/mobile layout review and demo data setup.

## Important payment boundary

The application records payments confirmed by staff after receiving Cash, MTN Mobile Money or Orange Money outside the app. It does not initiate or independently verify those transactions. Refunds are recorded separately after money is returned externally.
