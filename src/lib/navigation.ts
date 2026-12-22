import type { AppRole } from "@/lib/auth";
import type { MessageKey } from "@/lib/i18n";

export type AppPath =
  | "/dashboard"
  | "/orders"
  | "/kitchen"
  | "/payments"
  | "/reports"
  | "/tables"
  | "/menu"
  | "/staff";

export interface NavItem {
  to: AppPath;
  labelKey: MessageKey;
  descriptionKey?: MessageKey;
  roles: readonly AppRole[];
}

// These are navigation conveniences. The database independently enforces the same role boundaries.
export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/dashboard", labelKey: "nav.dashboard", roles: ["owner", "waiter", "kitchen_staff"] },
  { to: "/orders", labelKey: "nav.orders", descriptionKey: "desc.orders", roles: ["owner", "waiter"] },
  { to: "/kitchen", labelKey: "nav.kitchen", descriptionKey: "desc.kitchen", roles: ["kitchen_staff"] },
  { to: "/payments", labelKey: "nav.payments", descriptionKey: "desc.payments", roles: ["owner"] },
  { to: "/reports", labelKey: "nav.reports", descriptionKey: "desc.reports", roles: ["owner"] },
  { to: "/tables", labelKey: "nav.tables", descriptionKey: "desc.tables", roles: ["owner"] },
  { to: "/menu", labelKey: "nav.menu", descriptionKey: "desc.menu", roles: ["owner", "waiter"] },
  { to: "/staff", labelKey: "nav.staff", descriptionKey: "desc.staff", roles: ["owner"] },
];

export function navItemsForRole(role: AppRole): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export function canAccess(role: AppRole, path: AppPath): boolean {
  return NAV_ITEMS.some((item) => item.to === path && item.roles.includes(role));
}
