import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CalendarDays, Coins, FileText, RotateCcw, ShoppingBag } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

const db = supabase as unknown as SupabaseClient;

type PaymentRow = {
  id: string;
  amount: number;
  method: "cash" | "mobile_money" | "card" | "other";
  mobile_money_provider: "mtn" | "orange" | null;
  created_at: string;
};
type RefundRow = { amount: number; processed_at: string | null };
type OrderRow = { id: string; status: string; created_at: string };
type ItemRow = { order_id: string; item_name: string; quantity: number; line_total: number; is_paid: boolean };

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({ meta: [{ title: "Reports · Restaurant Sales & Orders" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/reports")) throw redirect({ to: "/dashboard" });
  },
  component: ReportsPage,
});

function localDateString(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}

function formatDate(value: string, lang: "en" | "fr") {
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "medium" }).format(new Date(value));
}

function ReportsPage() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const today = new Date();
  const defaultStart = new Date(today);
  defaultStart.setDate(defaultStart.getDate() - 6);
  const [fromDate, setFromDate] = useState(localDateString(defaultStart));
  const [toDate, setToDate] = useState(localDateString(today));

  const validRange = Boolean(fromDate && toDate && fromDate <= toDate);
  const startIso = validRange ? new Date(`${fromDate}T00:00:00`).toISOString() : "";
  const endExclusive = validRange
    ? new Date(new Date(`${toDate}T00:00:00`).getTime() + 24 * 60 * 60 * 1000).toISOString()
    : "";

  const paymentsQuery = useQuery({
    queryKey: ["reports-payments", staff.restaurant.id, fromDate, toDate],
    enabled: validRange,
    queryFn: async () => {
      const { data, error } = await db.from("payments")
        .select("id,amount,method,mobile_money_provider,created_at")
        .eq("restaurant_id", staff.restaurant.id)
        .gte("created_at", startIso)
        .lt("created_at", endExclusive)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as PaymentRow[];
    },
  });

  const refundsQuery = useQuery({
    queryKey: ["reports-completed-refunds", staff.restaurant.id, fromDate, toDate],
    enabled: validRange,
    queryFn: async () => {
      const { data, error } = await db.from("refunds")
        .select("amount,processed_at")
        .eq("restaurant_id", staff.restaurant.id)
        .eq("status", "completed")
        .gte("processed_at", startIso)
        .lt("processed_at", endExclusive);
      if (error) throw error;
      return (data ?? []) as RefundRow[];
    },
  });

  const ordersQuery = useQuery({
    queryKey: ["reports-orders", staff.restaurant.id, fromDate, toDate],
    enabled: validRange,
    queryFn: async () => {
      const { data, error } = await db.from("orders")
        .select("id,status,created_at")
        .eq("restaurant_id", staff.restaurant.id)
        .gte("created_at", startIso)
        .lt("created_at", endExclusive)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as OrderRow[];
    },
  });

  const orderIds = useMemo(() => (ordersQuery.data ?? []).map((order) => order.id), [ordersQuery.data]);
  const itemsQuery = useQuery({
    queryKey: ["reports-paid-items", staff.restaurant.id, orderIds],
    enabled: validRange && ordersQuery.isSuccess && orderIds.length > 0,
    queryFn: async () => {
      const { data, error } = await db.from("order_items")
        .select("order_id,item_name,quantity,line_total,is_paid")
        .eq("restaurant_id", staff.restaurant.id)
        .eq("is_paid", true)
        .in("order_id", orderIds);
      if (error) throw error;
      return (data ?? []) as ItemRow[];
    },
  });

  const payments = paymentsQuery.data ?? [];
  const refunds = refundsQuery.data ?? [];
  const orders = ordersQuery.data ?? [];
  const paidItems = itemsQuery.data ?? [];
  const paymentTotal = payments.reduce((sum, row) => sum + row.amount, 0);
  const refundTotal = refunds.reduce((sum, row) => sum + row.amount, 0);
  const servedOrders = orders.filter((order) => order.status === "served").length;
  const cancelledOrders = orders.filter((order) => order.status === "cancelled").length;

  const methods = useMemo(() => {
    const values = new Map<string, number>();
    for (const payment of payments) {
      const key = payment.method === "mobile_money"
        ? (payment.mobile_money_provider ?? "mobile_money")
        : payment.method;
      values.set(key, (values.get(key) ?? 0) + payment.amount);
    }
    return [...values.entries()].sort((a, b) => b[1] - a[1]);
  }, [payments]);

  const itemSummary = useMemo(() => {
    const values = new Map<string, { quantity: number; amount: number }>();
    for (const item of paidItems) {
      const current = values.get(item.item_name) ?? { quantity: 0, amount: 0 };
      current.quantity += item.quantity;
      current.amount += item.line_total ?? 0;
      values.set(item.item_name, current);
    }
    return [...values.entries()].map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.quantity - a.quantity || b.amount - a.amount)
      .slice(0, 10);
  }, [paidItems]);

  const daily = useMemo(() => {
    const values = new Map<string, { payments: number; refunds: number }>();
    for (const payment of payments) {
      const key = localDateString(new Date(payment.created_at));
      const current = values.get(key) ?? { payments: 0, refunds: 0 };
      current.payments += payment.amount;
      values.set(key, current);
    }
    for (const refund of refunds) {
      if (!refund.processed_at) continue;
      const key = localDateString(new Date(refund.processed_at));
      const current = values.get(key) ?? { payments: 0, refunds: 0 };
      current.refunds += refund.amount;
      values.set(key, current);
    }
    return [...values.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [payments, refunds]);

  const hasError = paymentsQuery.isError || refundsQuery.isError || ordersQuery.isError || itemsQuery.isError;
  const isLoading = paymentsQuery.isPending || refundsQuery.isPending || ordersQuery.isPending || (itemsQuery.isPending && orderIds.length > 0);

  function methodLabel(method: string) {
    const key: Record<string, MessageKey> = {
      cash: "reports.method.cash",
      mtn: "reports.method.mtn",
      orange: "reports.method.orange",
      mobile_money: "reports.method.mobile_money",
      card: "reports.method.card",
      other: "reports.method.other",
    };
    return t(key[method] ?? "reports.method.other");
  }

  return (
    <>
      <PageHeader title={t("reports.title")} description={t("reports.description")} />
      <div className="mb-5 grid gap-3 rounded-xl border border-border bg-card p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end sm:p-4">
        <div className="space-y-2">
          <Label htmlFor="report-from">{t("reports.from")}</Label>
          <Input id="report-from" type="date" value={fromDate} max={toDate || undefined} onChange={(event) => setFromDate(event.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="report-to">{t("reports.to")}</Label>
          <Input id="report-to" type="date" value={toDate} min={fromDate || undefined} onChange={(event) => setToDate(event.target.value)} />
        </div>
        <Badge variant="secondary" className="h-9 w-fit gap-2 px-3"><CalendarDays className="size-3" />{t("reports.dateRange")}</Badge>
      </div>
      {!validRange ? <p className="mb-4 text-sm text-destructive">{t("reports.invalidRange")}</p> : null}
      {hasError ? <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("reports.loadError")}</div> : null}

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Coins className="size-4" />{t("reports.recordedPayments")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{isLoading ? "—" : formatMoney(paymentTotal, staff.restaurant.currency)}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><RotateCcw className="size-4" />{t("reports.refundsCompleted")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{isLoading ? "—" : formatMoney(refundTotal, staff.restaurant.currency)}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("reports.netRecorded")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{isLoading ? "—" : formatMoney(paymentTotal - refundTotal, staff.restaurant.currency)}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><ShoppingBag className="size-4" />{t("reports.servedOrders")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{isLoading ? "—" : servedOrders}</p><p className="mt-1 text-xs text-muted-foreground">{t("reports.cancelledOrders")}: {cancelledOrders}</p></CardContent>
        </Card>
      </div>

      <div className="grid min-w-0 gap-5 xl:grid-cols-2">
        <section className="min-w-0">
          <div className="mb-3 flex items-center gap-2"><FileText className="size-4 text-muted-foreground" /><h2 className="font-display text-lg font-semibold">{t("reports.dailyActivity")}</h2></div>
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>{t("reports.date")}</TableHead><TableHead className="text-right">{t("reports.payments")}</TableHead><TableHead className="text-right">{t("reports.refunds")}</TableHead><TableHead className="text-right">{t("reports.net")}</TableHead></TableRow></TableHeader>
              <TableBody>
                {isLoading ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">{t("common.loading")}</TableCell></TableRow>
                  : daily.length === 0 ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">{t("reports.noActivity")}</TableCell></TableRow>
                  : daily.map(([date, amount]) => <TableRow key={date}><TableCell>{formatDate(date + "T12:00:00", lang)}</TableCell><TableCell className="text-right">{formatMoney(amount.payments, staff.restaurant.currency)}</TableCell><TableCell className="text-right">{formatMoney(amount.refunds, staff.restaurant.currency)}</TableCell><TableCell className="text-right font-semibold">{formatMoney(amount.payments - amount.refunds, staff.restaurant.currency)}</TableCell></TableRow>)}
              </TableBody>
            </Table>
          </div>
        </section>

        <section className="min-w-0">
          <div className="mb-3 flex items-center gap-2"><Coins className="size-4 text-muted-foreground" /><h2 className="font-display text-lg font-semibold">{t("reports.paymentMethods")}</h2></div>
          <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
            {isLoading ? <p className="py-5 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
              : methods.length === 0 ? <p className="py-5 text-center text-sm text-muted-foreground">{t("reports.noPayments")}</p>
              : <div className="space-y-4">{methods.map(([method, amount]) => {
                const percentage = paymentTotal > 0 ? Math.round((amount / paymentTotal) * 100) : 0;
                return <div key={method} className="space-y-1"><div className="flex items-center justify-between gap-3 text-sm"><span>{methodLabel(method)}</span><span className="font-semibold tabular-nums">{formatMoney(amount, staff.restaurant.currency)} · {percentage}%</span></div><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${percentage}%` }} /></div></div>;
              })}</div>}
          </div>
        </section>

        <section className="min-w-0 xl:col-span-2">
          <div className="mb-3 flex items-center gap-2"><ShoppingBag className="size-4 text-muted-foreground" /><h2 className="font-display text-lg font-semibold">{t("reports.topItems")}</h2></div>
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>{t("reports.menuItem")}</TableHead><TableHead className="text-right">{t("reports.quantitySold")}</TableHead><TableHead className="text-right">{t("reports.itemValue")}</TableHead></TableRow></TableHeader>
              <TableBody>
                {isLoading ? <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">{t("common.loading")}</TableCell></TableRow>
                  : itemSummary.length === 0 ? <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">{t("reports.noItems")}</TableCell></TableRow>
                  : itemSummary.map((item) => <TableRow key={item.name}><TableCell className="font-medium">{item.name}</TableCell><TableCell className="text-right tabular-nums">{item.quantity}</TableCell><TableCell className="text-right font-semibold">{formatMoney(item.amount, staff.restaurant.currency)}</TableCell></TableRow>)}
              </TableBody>
            </Table>
          </div>
        </section>
      </div>
      <p className="mt-5 text-xs text-muted-foreground">{t("reports.disclaimer")}</p>
    </>
  );
}
