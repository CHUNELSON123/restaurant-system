import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";

import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { sessionQuery } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Staff sign in · Restaurant Sales & Orders" },
      { name: "description", content: "Sign in for restaurant employees." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Staff sign in · Restaurant Sales & Orders" },
      { property: "og:description", content: "Sign in for restaurant employees." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Someone already signed in has nothing to do here.
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) void navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (signInError) {
      setPending(false);
      setError(signInError.status === 400 ? t("auth.invalid") : t("common.error"));
      return;
    }
    queryClient.removeQueries({ queryKey: sessionQuery.queryKey });
    await navigate({ to: "/dashboard", replace: true });
  }

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="hidden flex-col justify-between bg-sidebar p-12 text-sidebar-foreground lg:flex">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-sidebar-primary">
          {t("app.name")}
        </p>
        <p className="max-w-md font-display text-4xl font-semibold leading-tight text-sidebar-accent-foreground">
          {t("app.tagline")}
        </p>
        <span className="h-1 w-16 rounded-full bg-sidebar-primary" />
      </aside>

      <main className="flex flex-col px-6 py-6 sm:px-12">
        <div className="flex justify-end">
          <LanguageToggle />
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <p className="mb-6 text-xs font-semibold uppercase tracking-[0.2em] text-primary lg:hidden">
            {t("app.name")}
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{t("auth.title")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("auth.subtitle")}</p>

          <form onSubmit={(e) => void onSubmit(e)} className="mt-8 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">{t("auth.email")}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("auth.password")}</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm font-medium text-destructive">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="h-11 w-full" disabled={pending}>
              {pending ? t("auth.submitting") : t("auth.submit")}
            </Button>
          </form>

          <p className="mt-6 text-xs text-muted-foreground">{t("auth.noRegistration")}</p>
        </div>
      </main>
    </div>
  );
}
