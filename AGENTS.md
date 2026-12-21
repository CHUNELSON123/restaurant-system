<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database migrations.** Add schema changes as new, additive files in `supabase/migrations/` on a dedicated feature branch and submit them for review in a pull request. Never edit an already-merged migration or drop/recreate existing application tables to implement a feature. Do not apply migrations to the connected live Supabase project without the user's explicit instruction; the user applies reviewed migrations after taking a backup.
- **Generated files.** Do not hand-edit generated Supabase types. After a reviewed migration is applied, regenerate `src/integrations/supabase/types.ts` with the Supabase CLI and commit the generated result.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Permissions live in the database (RLS policies and triggers); UI role checks in `src/lib/navigation.ts` only decide what is shown. Why: the brief requires enforcement at the database level.
- Roles are stored in `public.user_roles`, never on `profiles`; policies use `has_role()` and `current_restaurant_id()`. Why: prevents privilege escalation and policy recursion.
- Protected pages live under `src/routes/_authenticated/`; its `route.tsx` is the only session gate and puts the employee (`staff`) in route context, read with `useStaff()`. Role-limited pages add a `canAccess` check in `beforeLoad`. Why: one gate, no per-page session code.
- The service-role key is used only in `*.server.ts` helpers, after the caller's own token has proven who they are and that they are an owner. Why: it bypasses RLS.
- All visible text goes through `t()` from `src/lib/i18n.tsx` with both English and French entries. Why: every employee can switch language.
- Money is stored as whole integers in the restaurant's currency (XAF has no decimals). Why: avoids rounding errors.
