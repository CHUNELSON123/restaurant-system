import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { useStaff } from "@/hooks/use-staff";
import { useI18n } from "@/lib/i18n";
import { navItemsForRole } from "@/lib/navigation";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard · Restaurant Sales & Orders" },
      { name: "description", content: "Your restaurant workspace." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Dashboard · Restaurant Sales & Orders" },
      { property: "og:description", content: "Your restaurant workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const staff = useStaff();
  const { t } = useI18n();
  const sections = navItemsForRole(staff.role).filter((item) => item.to !== "/dashboard");

  return (
    <>
      <PageHeader
        title={`${t("dashboard.welcome")}, ${staff.fullName}`}
        description={`${t("dashboard.signedInAs")} ${t(`role.${staff.role}`)} · ${staff.restaurant.name}`}
      />
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.15em] text-muted-foreground">
        {t("dashboard.sections")}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {sections.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="group rounded-lg border border-border bg-card p-5 transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-ring"
          >
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <h3 className="truncate font-display text-lg font-semibold">{t(item.labelKey)}</h3>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
            </div>
            {item.descriptionKey ? (
              <p className="mt-2 text-sm text-muted-foreground">{t(item.descriptionKey)}</p>
            ) : null}
          </Link>
        ))}
      </div>
    </>
  );
}
