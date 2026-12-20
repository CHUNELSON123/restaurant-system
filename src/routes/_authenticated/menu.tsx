import { createFileRoute, redirect } from "@tanstack/react-router";

import { SectionPlaceholder } from "@/components/section-placeholder";
import { canAccess } from "@/lib/navigation";

export const Route = createFileRoute("/_authenticated/menu")({
  head: () => ({
    meta: [
      { title: "Menu · Restaurant Sales & Orders" },
      { name: "description", content: "Menu for your restaurant." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Menu · Restaurant Sales & Orders" },
      { property: "og:description", content: "Menu for your restaurant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/menu")) throw redirect({ to: "/dashboard" });
  },
  component: () => <SectionPlaceholder titleKey="nav.menu" descriptionKey="desc.menu" />,
});
