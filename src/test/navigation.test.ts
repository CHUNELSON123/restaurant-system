import { describe, expect, it } from "vitest";

import { canAccess, navItemsForRole } from "@/lib/navigation";

const paths = (role: Parameters<typeof navItemsForRole>[0]) => navItemsForRole(role).map((item) => item.to);

describe("role-based navigation", () => {
  it("shows kitchen staff only the dashboard and kitchen queue", () => {
    expect(paths("kitchen_staff")).toEqual(["/dashboard", "/kitchen"]);
  });

  it("shows waiters the dashboard, order workflow and available menu", () => {
    expect(paths("waiter")).toEqual(["/dashboard", "/orders", "/menu"]);
  });

  it("shows owners oversight and management pages, never operational kitchen controls", () => {
    expect(paths("owner")).toEqual([
      "/dashboard",
      "/orders",
      "/payments",
      "/reports",
      "/tables",
      "/menu",
      "/staff",
    ]);
  });

  it("keeps staff and menu administration to owners while allowing waiter menu read access", () => {
    expect(canAccess("owner", "/staff")).toBe(true);
    expect(canAccess("waiter", "/staff")).toBe(false);
    expect(canAccess("kitchen_staff", "/staff")).toBe(false);
    expect(canAccess("owner", "/menu")).toBe(true);
    expect(canAccess("waiter", "/menu")).toBe(true);
    expect(canAccess("kitchen_staff", "/menu")).toBe(false);
  });

  it("keeps payment ledger and kitchen controls in their proper roles", () => {
    expect(canAccess("owner", "/payments")).toBe(true);
    expect(canAccess("owner", "/reports")).toBe(true);
    expect(canAccess("waiter", "/reports")).toBe(false);
    expect(canAccess("kitchen_staff", "/reports")).toBe(false);
    expect(canAccess("waiter", "/payments")).toBe(false);
    expect(canAccess("kitchen_staff", "/payments")).toBe(false);
    expect(canAccess("kitchen_staff", "/kitchen")).toBe(true);
    expect(canAccess("owner", "/kitchen")).toBe(false);
    expect(canAccess("waiter", "/kitchen")).toBe(false);
  });
});
