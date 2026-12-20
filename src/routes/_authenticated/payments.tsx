import { createFileRoute, redirect } from "@tanstack/react-router";

import { SectionPlaceholder } from "@/components/section-placeholder";
import { canAccess } from "@/lib/navigation";

export const Route = createFileRoute("/_authenticated/payments")({
  head: () => ({
    meta: [
      { title: "Payments · Restaurant Sales & Orders" },
      { name: "description", content: "Payments for your restaurant." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Payments · Restaurant Sales & Orders" },
      { property: "og:description", content: "Payments for your restaurant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/payments")) throw redirect({ to: "/dashboard" });
  },
  component: () => <SectionPlaceholder titleKey="nav.payments" descriptionKey="desc.payments" />,
});
