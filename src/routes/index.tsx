import { createFileRoute, redirect } from "@tanstack/react-router";

// Staff-only app: the home address leads to the dashboard, which asks for sign-in when needed.
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Restaurant Sales & Orders" },
      { name: "description", content: "Order, kitchen and sales management for restaurant teams." },
      { property: "og:title", content: "Restaurant Sales & Orders" },
      { property: "og:description", content: "Order, kitchen and sales management for restaurant teams." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: () => {
    throw redirect({ to: "/dashboard" });
  },
});
