import { createFileRoute, redirect } from "@tanstack/react-router";

import { SectionPlaceholder } from "@/components/section-placeholder";
import { canAccess } from "@/lib/navigation";

export const Route = createFileRoute("/_authenticated/orders")({
  head: () => ({
    meta: [
      { title: "Orders · Restaurant Sales & Orders" },
      { name: "description", content: "Orders for your restaurant." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Orders · Restaurant Sales & Orders" },
      { property: "og:description", content: "Orders for your restaurant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/orders")) throw redirect({ to: "/dashboard" });
  },
  component: () => <SectionPlaceholder titleKey="nav.orders" descriptionKey="desc.orders" />,
});
