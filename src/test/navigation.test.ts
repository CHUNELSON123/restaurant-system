import { describe, expect, it } from "vitest";

import { canAccess, navItemsForRole } from "@/lib/navigation";

const paths = (role: Parameters<typeof navItemsForRole>[0]) => navItemsForRole(role).map((i) => i.to);

describe("role-based navigation", () => {
  it("shows kitchen staff only the dashboard and the kitchen", () => {
    expect(paths("kitchen_staff")).toEqual(["/dashboard", "/kitchen"]);
  });

  it("shows waiters orders and payments but no management screens", () => {
    expect(paths("waiter")).toEqual(["/dashboard", "/orders", "/payments"]);
  });

  it("shows owners every section", () => {
    expect(paths("owner")).toEqual([
      "/dashboard",
      "/orders",
      "/kitchen",
      "/payments",
      "/tables",
      "/menu",
      "/staff",
      "/reports",
    ]);
  });

  it("keeps staff management and reports to owners", () => {
    expect(canAccess("owner", "/staff")).toBe(true);
    expect(canAccess("waiter", "/staff")).toBe(false);
    expect(canAccess("kitchen_staff", "/staff")).toBe(false);
    expect(canAccess("owner", "/reports")).toBe(true);
    expect(canAccess("waiter", "/reports")).toBe(false);
    expect(canAccess("kitchen_staff", "/reports")).toBe(false);
  });

  it("keeps kitchen staff out of orders and payments screens", () => {
    expect(canAccess("kitchen_staff", "/orders")).toBe(false);
    expect(canAccess("kitchen_staff", "/payments")).toBe(false);
  });
});
