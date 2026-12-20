import { createFileRoute, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { sessionQuery } from "@/lib/auth";

// The session lives in the browser, so this subtree is client-rendered and gated here once.
// Every page below it reads the employee from this route's context.
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    const state = await context.queryClient.fetchQuery(sessionQuery);
    if (state.status === "signed_out") throw redirect({ to: "/auth" });
    if (state.status === "no_access") throw redirect({ to: "/no-access" });
    return { staff: state.staff };
  },
  component: AppShell,
});
