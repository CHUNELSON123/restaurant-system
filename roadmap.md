# Roadmap

- [x] Database schema, roles and access rules
- [x] Sign-in, protected pages, role-based navigation, dashboard layout
- [x] Staff screen: owners add waiter and kitchen accounts, activate/deactivate
- [x] English/French switch per employee
- [ ] First restaurant and owner account (waits on the user: created once in Supabase)
- [ ] Public sign-ups switched off in Supabase Auth settings (waits on the user)
- [ ] Signed-in screens and database rules exercised with real accounts (waits on the first owner account)

## Next implementation stages

- [ ] Review and apply the per-item kitchen workflow migration in a disposable Supabase project, then apply to the demo project after validation.
- [ ] Regenerate Supabase TypeScript types after the new schema is applied.
- [ ] Build Waiter order creation, payment confirmation, item additions/removals, and order history.
- [ ] Build the Kitchen Staff item queue and per-item preparation actions.
- [ ] Test Owner, Waiter, and Kitchen Staff RLS with separate accounts.
- [x] Build owner sales reports for recorded payments, refunds, payment methods, paid orders and top paid menu items.
- [ ] Complete end-to-end acceptance testing with separate Owner, Waiter and Kitchen Staff accounts.
