import { createFileRoute, redirect } from "@tanstack/react-router";

import { SectionPlaceholder } from "@/components/section-placeholder";
import { canAccess } from "@/lib/navigation";

export const Route = createFileRoute("/_authenticated/kitchen")({
  head: () => ({
    meta: [
      { title: "Kitchen · Restaurant Sales & Orders" },
      { name: "description", content: "Kitchen for your restaurant." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Kitchen · Restaurant Sales & Orders" },
      { property: "og:description", content: "Kitchen for your restaurant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/kitchen")) throw redirect({ to: "/dashboard" });
  },
  component: () => <SectionPlaceholder titleKey="nav.kitchen" descriptionKey="desc.kitchen" />,
});
