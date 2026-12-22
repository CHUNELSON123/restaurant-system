# Restaurant Sales & Order Management System

A lightweight restaurant operations MVP for medium-sized restaurants in Cameroon. It helps staff manage dine-in orders, record payments received outside the app, coordinate meal preparation and give the Owner clear visibility into recorded sales.

## What the MVP includes

### Owner
- Manage menu items, meal photos, prices, categories and separate Active/Inactive and Available/Unavailable states.
- Create and deactivate Waiter and Kitchen Staff accounts.
- Manage dining tables.
- Monitor orders and inspect payment and change history.
- Cancel paid or partially paid open orders with a reason.
- Record Pending refunds and finalize them as Completed only after money is returned externally, or mark them Rejected.
- Review daily/date-range sales reports and payment-method totals.

### Waiter
- Browse the Available Menu and let the customer select meals on the Waiter's signed-in device.
- Review the basket, choose an active dining table and create an order.
- Confirm Cash, MTN Mobile Money or Orange Money payments after receiving them outside the app.
- Add paid-order items, confirm their additional payment, and serve meals marked Ready.

### Kitchen Staff
- See only paid/released meal items.
- Move each meal through Submitted, Preparing and Ready.
- Report a preparation issue with a note and resume preparation when resolved.

## Important product boundaries

- The customer does not have an account or public ordering route. The customer chooses meals with the Waiter; the Waiter reviews and submits the order.
- The app records payment confirmations; it does not move money or independently verify MTN/Orange transactions.
- Refunds are separate records. Pending or Rejected refunds do not count as returned money.
- No QR self-ordering, inventory forecasting, supplier management, payroll, advanced accounting or multi-branch management is included in this MVP.

## Technology

- React, TypeScript, TanStack Start and TanStack Router
- Tailwind CSS and shadcn/ui
- Supabase Auth, PostgreSQL, Row Level Security and database functions
- React Query
- Bun for dependency management and scripts

## Local development

Requirements: Bun, Supabase CLI and Docker (required by the local Supabase stack).

```sh
bun install --frozen-lockfile
bun run dev
```

The app uses the configured Supabase project URL and publishable key in `src/integrations/supabase/client.ts`. Publishable/anon keys are intended for browser use; all authorization must continue to be enforced by RLS and database functions.

Staff creation runs on the server and requires these server-side environment variables:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Never expose `SUPABASE_SERVICE_ROLE_KEY` in browser code, client-side environment variables, logs or screenshots.

## Database migrations

Migrations are in `supabase/migrations/` and must be applied in timestamp order.

For a local disposable database:

```sh
supabase start
supabase db reset --local
```

For a linked project, first make a database backup and confirm the target project:

```sh
supabase link --project-ref <project-ref>
supabase db push
```

Do not apply migrations to the restaurant's live database until the PR has been reviewed and merged, a backup exists, and the target Supabase project has been confirmed. After applying schema changes, regenerate the Supabase TypeScript types using the Supabase CLI and run the application checks. Do not hand-edit generated types. Existing refund rows are assigned Pending by the new refund lifecycle migration because the previous schema did not distinguish recorded refunds from money actually returned. The Owner should review legacy refund rows and mark them Completed only when the external return can be confirmed; otherwise leave them Pending or mark them Rejected.

## Quality checks

```sh
bun x tsc --noEmit
bun x eslint .
bun run test
bun run build
```

GitHub Actions also replays all migrations against a disposable local Supabase database. A successful CI run is not proof that the connected demo/production Supabase project has been migrated or that the workflows have been manually tested with separate employee accounts.

## MVP test guide

Start with [docs/MVP-TEST-GUIDE.md](docs/MVP-TEST-GUIDE.md). It covers setup, Owner/Waiter/Kitchen tests, payments, kitchen release, paid-order changes, refunds, reports, role boundaries and responsive checks.

The detailed role and item workflow checklist is in [docs/order-item-workflow-validation.md](docs/order-item-workflow-validation.md).
