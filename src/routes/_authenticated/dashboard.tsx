import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ChefHat,
  ClipboardList,
  Clock3,
  Coins,
  ShoppingBag,
  UtensilsCrossed,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { useI18n, type MessageKey } from "@/lib/i18n";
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

type OrderRow = {
  id: string;
  status: string;
  total_amount: number;
  payment_status: string;
  created_at: string;
};

type Metric = {
  label: string;
  value: string;
  description: string;
  icon: typeof ClipboardList;
};

const db = supabase as unknown as SupabaseClient;

function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDate(value: string, language: "en" | "fr") {
  return new Intl.DateTimeFormat(language === "fr" ? "fr-FR" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function DashboardPage() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const sections = navItemsForRole(staff.role).filter((item) => item.to !== "/dashboard");
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

  const ordersQuery = useQuery({
    queryKey: ["dashboard-orders", staff.restaurant.id, staff.role],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("id,status,total_amount,payment_status,created_at")
        .eq("restaurant_id", staff.restaurant.id)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data as OrderRow[];
    },
  });

  const paymentsQuery = useQuery({
    queryKey: ["dashboard-payments-today", staff.restaurant.id, dayStart],
    enabled: staff.role !== "kitchen_staff",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select("amount")
        .eq("restaurant_id", staff.restaurant.id)
        .gte("created_at", dayStart);
      if (error) throw error;
      return data;
    },
  });

  const refundsQuery = useQuery({
    queryKey: ["dashboard-refunds-today", staff.restaurant.id, dayStart],
    enabled: staff.role === "owner",
    queryFn: async () => {
      const { data, error } = await db
        .from("refunds")
        .select("amount")
        .eq("restaurant_id", staff.restaurant.id)
        .eq("status", "completed")
        .gte("processed_at", dayStart);
      if (error) throw error;
      return data;
    },
  });

  const menuQuery = useQuery({
    queryKey: ["dashboard-menu-count", staff.restaurant.id],
    enabled: staff.role === "owner",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("menu_items")
        .select("id,is_available")
        .eq("restaurant_id", staff.restaurant.id);
      if (error) throw error;
      return data;
    },
  });

  const orders = ordersQuery.data ?? [];
  const todayOrders = orders.filter((order) => order.created_at >= dayStart);
  const openOrders = orders.filter(
    (order) => !["served", "cancelled"].includes(String(order.status)),
  );
  const submittedOrders = orders.filter((order) => order.status === "submitted");
  const preparingOrders = orders.filter((order) => order.status === "preparing");
  const readyOrders = orders.filter((order) => order.status === "ready");
  const awaitingPaymentOrders = orders.filter(
    (order) => String(order.status) === "awaiting_payment",
  );
  const paymentsToday = (paymentsQuery.data ?? []).reduce(
    (sum, payment) => sum + payment.amount,
    0,
  );
  const refundsToday = (refundsQuery.data ?? []).reduce(
    (sum, refund) => sum + refund.amount,
    0,
  );
  const availableMenuItems = (menuQuery.data ?? []).filter(
    (item) => item.is_available,
  ).length;

  const metrics: Metric[] =
    staff.role === "owner"
      ? [
          {
            label: t("dashboard.salesToday"),
            value: formatMoney(paymentsToday - refundsToday, staff.restaurant.currency),
            description: t("dashboard.netAfterRefunds"),
            icon: Coins,
          },
          {
            label: t("dashboard.ordersToday"),
            value: String(todayOrders.length),
            description: t("dashboard.createdToday"),
            icon: ClipboardList,
          },
          {
            label: t("dashboard.openOrders"),
            value: String(openOrders.length),
            description: t("dashboard.notServedOrCancelled"),
            icon: Clock3,
          },
          {
            label: t("dashboard.availableMenuItems"),
            value: String(availableMenuItems),
            description: t("dashboard.readyToOrder"),
            icon: UtensilsCrossed,
          },
        ]
      : staff.role === "waiter"
        ? [
            {
              label: t("dashboard.ordersToday"),
              value: String(todayOrders.length),
              description: t("dashboard.createdToday"),
              icon: ClipboardList,
            },
            {
              label: t("dashboard.awaitingPayment"),
              value: String(awaitingPaymentOrders.length),
              description: t("dashboard.customerPaymentNeeded"),
              icon: Coins,
            },
            {
              label: t("dashboard.readyToServe"),
              value: String(readyOrders.length),
              description: t("dashboard.readyForCustomer"),
              icon: ShoppingBag,
            },
            {
              label: t("dashboard.openOrders"),
              value: String(openOrders.length),
              description: t("dashboard.notServedOrCancelled"),
              icon: Clock3,
            },
          ]
        : [
            {
              label: t("dashboard.newKitchenOrders"),
              value: String(submittedOrders.length),
              description: t("dashboard.waitingToStart"),
              icon: ChefHat,
            },
            {
              label: t("dashboard.preparing"),
              value: String(preparingOrders.length),
              description: t("dashboard.inPreparation"),
              icon: Clock3,
            },
            {
              label: t("dashboard.readyForPickup"),
              value: String(readyOrders.length),
              description: t("dashboard.waiterToServe"),
              icon: ShoppingBag,
            },
          ];

  const dataError =
    ordersQuery.isError ||
    (staff.role !== "kitchen_staff" && paymentsQuery.isError) ||
    (staff.role === "owner" && (refundsQuery.isError || menuQuery.isError));

  return (
    <>
      <PageHeader
        title={t("dashboard.welcome") + ", " + staff.fullName}
        description={
          t("dashboard.signedInAs") +
          " " +
          t(("role." + staff.role) as MessageKey) +
          " · " +
          staff.restaurant.name
        }
      />

      {dataError ? (
        <div className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          {t("dashboard.loadError")}
        </div>
      ) : null}

      <div className={"mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:gap-4 " + (metrics.length === 3 ? "xl:grid-cols-3" : "xl:grid-cols-4")}>
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <Card key={metric.label}>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  {metric.label}
                </CardTitle>
                <Icon className="size-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <p className="font-display text-2xl font-semibold">
                  {ordersQuery.isPending ? "—" : metric.value}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{metric.description}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(280px,0.7fr)]">
        <section className="min-w-0">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold">{t("dashboard.recentOrders")}</h2>
            {staff.role !== "kitchen_staff" ? (
              <Link to="/orders" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                {t("dashboard.viewOrders")} <ArrowRight className="size-4" />
              </Link>
            ) : (
              <Link to="/kitchen" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                {t("dashboard.openKitchen")} <ArrowRight className="size-4" />
              </Link>
            )}
          </div>

          <div className="overflow-hidden rounded-lg border border-border bg-card">
            {ordersQuery.isPending ? (
              <p className="p-6 text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : orders.length === 0 ? (
              <div className="p-8 text-center">
                <ClipboardList className="mx-auto mb-3 size-8 text-muted-foreground" />
                <p className="font-medium">{t("dashboard.noOrders")}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("dashboard.ordersWillAppear")}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {orders.slice(0, 6).map((order) => (
                  <div key={order.id} className="flex min-w-0 items-center justify-between gap-3 p-3 sm:gap-4 sm:p-4">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {t("dashboard.order")} #{order.id.slice(0, 8).toUpperCase()}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatDate(order.created_at, lang)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold">
                        {formatMoney(order.total_amount, staff.restaurant.currency)}
                      </p>
                      <Badge
                        variant={
                          order.status === "ready" || order.status === "served"
                            ? "default"
                            : order.status === "cancelled"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {t(("orders.status." + String(order.status)) as MessageKey)}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section>
          <h2 className="mb-3 font-display text-lg font-semibold">
            {t("dashboard.yourSections")}
          </h2>
          <div className="grid gap-3">
            {sections.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div className="min-w-0">
                  <p className="font-medium">{t(item.labelKey)}</p>
                  {item.descriptionKey ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t(item.descriptionKey)}
                    </p>
                  ) : null}
                </div>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </Link>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
