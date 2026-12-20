import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/no-access")({
  head: () => ({
    meta: [
      { title: "No access · Restaurant Sales & Orders" },
      { name: "description", content: "This account cannot use the restaurant system." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "No access · Restaurant Sales & Orders" },
      { property: "og:description", content: "This account cannot use the restaurant system." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NoAccessPage,
});

function NoAccessPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="flex min-h-screen flex-col bg-background px-6 py-6">
      <div className="flex justify-end">
        <LanguageToggle />
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <h1 className="font-display text-3xl font-semibold tracking-tight">{t("noAccess.title")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{t("noAccess.body")}</p>
        <Button className="mt-6 w-fit" onClick={() => void signOut()}>
          {t("auth.signOut")}
        </Button>
      </div>
    </div>
  );
}
