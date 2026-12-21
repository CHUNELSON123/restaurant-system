import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CalendarDays, Coins, RotateCcw, ShoppingBag, Wallet } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

const db = supabase as unknown as SupabaseClient;
interface Order { id: string; status: string; payment_status: string; created_at: string }
interface Payment { id: string; order_id: string; amount: number; method: string; created_at: string }
interface Refund { id: string; order_id: string; payment_id: string; amount: number; created_at: string }
interface Item { order_id: string; item_name: string; quantity: number; unit_price: number; line_total: number | null; is_paid: boolean; kitchen_status: string }
interface ReportData { orders: Order[]; payments: Payment[]; refunds: Refund[]; items: Item[]; relatedOrders: Order[] }

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({ meta: [{ title: "Sales reports · Restaurant Sales & Orders" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/reports")) throw redirect({ to: "/dashboard" });
  },
  component: ReportsPage,
});

function localDate(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + d;
}
function startIso(value: string) { return new Date(value + "T00:00:00").toISOString(); }
function endExclusiveIso(value: string) {
  const end = new Date(value + "T00:00:00");
  end.setDate(end.getDate() + 1);
  return end.toISOString();
}
function money(value: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}
function dayLabel(value: string, language: "en" | "fr") {
  return new Intl.DateTimeFormat(language === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short" }).format(new Date(value + "T12:00:00"));
}
const msg = (value: string) => value as MessageKey;

function ReportsPage() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const today = new Date();
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 6);
  const [from, setFrom] = useState(localDate(weekAgo));
  const [to, setTo] = useState(localDate(today));

  const query = useQuery({
    queryKey: ["sales-report", staff.restaurant.id, from, to],
    enabled: Boolean(from && to && from <= to),
    queryFn: async () => {
      const [ordersResult, paymentsResult, refundsResult] = await Promise.all([
        db.from("orders").select("id,status,payment_status,created_at").eq("restaurant_id", staff.restaurant.id).gte("created_at", startIso(from)).lt("created_at", endExclusiveIso(to)),
        db.from("payments").select("id,order_id,amount,method,created_at").eq("restaurant_id", staff.restaurant.id).gte("created_at", startIso(from)).lt("created_at", endExclusiveIso(to)),
        db.from("refunds").select("id,order_id,payment_id,amount,created_at").eq("restaurant_id", staff.restaurant.id).gte("created_at", startIso(from)).lt("created_at", endExclusiveIso(to)),
      ]);
      if (ordersResult.error) throw ordersResult.error;
      if (paymentsResult.error) throw paymentsResult.error;
      if (refundsResult.error) throw refundsResult.error;
      const orders = (ordersResult.data ?? []) as Order[];
      const payments = (paymentsResult.data ?? []) as Payment[];
      const refunds = (refundsResult.data ?? []) as Refund[];
      const transactionOrderIds = [...new Set([...payments.map((x) => x.order_id), ...refunds.map((x) => x.order_id)])];
      let relatedOrders: Order[] = [];
      if (transactionOrderIds.length) {
        const related = await db.from("orders").select("id,status,payment_status,created_at").eq("restaurant_id", staff.restaurant.id).in("id", transactionOrderIds);
        if (related.error) throw related.error;
        relatedOrders = (related.data ?? []) as Order[];
      }
      const itemOrderIds = [...new Set([...orders.filter((x) => x.status !== "cancelled").map((x) => x.id), ...transactionOrderIds])];
      let items: Item[] = [];
      if (itemOrderIds.length) {
        const itemResult = await db.from("order_items").select("order_id,item_name,quantity,unit_price,line_total,is_paid,kitchen_status").eq("restaurant_id", staff.restaurant.id).in("order_id", itemOrderIds).eq("is_paid", true);
        if (itemResult.error) throw itemResult.error;
        items = (itemResult.data ?? []) as Item[];
      }
      return { orders, payments, refunds, items, relatedOrders } satisfies ReportData;
    },
  });

  const data = query.data;
  const summary = useMemo(() => {
    if (!data) return null;
    const orderById = new Map([...data.orders, ...data.relatedOrders].map((x) => [x.id, x]));
    const recordedPayments = data.payments.filter((x) => orderById.get(x.order_id)?.status !== "cancelled");
    const gross = recordedPayments.reduce((sum, x) => sum + x.amount, 0);
    const refundTotal = data.refunds.reduce((sum, x) => sum + x.amount, 0);
    const methods = new Map<string, number>();
    for (const payment of recordedPayments) methods.set(payment.method, (methods.get(payment.method) ?? 0) + payment.amount);
    const days = new Map<string, { payments: number; refunds: number }>();
    for (const payment of recordedPayments) {
      const date = localDate(new Date(payment.created_at));
      const row = days.get(date) ?? { payments: 0, refunds: 0 };
      row.payments += payment.amount;
      days.set(date, row);
    }
    for (const refund of data.refunds) {
      const date = localDate(new Date(refund.created_at));
      const row = days.get(date) ?? { payments: 0, refunds: 0 };
      row.refunds += refund.amount;
      days.set(date, row);
    }
    const activeOrderIds = new Set(data.orders.filter((x) => x.status !== "cancelled").map((x) => x.id));
    const topItems = new Map<string, { quantity: number; value: number }>();
    for (const item of data.items) {
      if (!activeOrderIds.has(item.order_id) || item.kitchen_status === "cancelled") continue;
      const row = topItems.get(item.item_name) ?? { quantity: 0, value: 0 };
      row.quantity += item.quantity;
      row.value += item.line_total ?? item.quantity * item.unit_price;
      topItems.set(item.item_name, row);
    }
    return {
      gross,
      refunds: refundTotal,
      net: gross - refundTotal,
      paidOrders: data.orders.filter((x) => x.status !== "cancelled" && ["paid", "partially_paid"].includes(x.payment_status)).length,
      totalOrders: data.orders.length,
      cancelledOrders: data.orders.filter((x) => x.status === "cancelled").length,
      methods: [...methods.entries()].sort((a, b) => b[1] - a[1]),
      daily: [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      topItems: [...topItems.entries()].sort((a, b) => b[1].quantity - a[1].quantity).slice(0, 10),
    };
  }, [data]);

  const invalidRange = !from || !to || from > to;
  return <>
    <PageHeader title={t("reports.title")} description={t("reports.description")} />
    <div className="mb-6 flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-end">
      <div className="space-y-1"><label htmlFor="report-from" className="text-sm font-medium">{t("reports.from")}</label><Input id="report-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
      <div className="space-y-1"><label htmlFor="report-to" className="text-sm font-medium">{t("reports.to")}</label><Input id="report-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
      <Button variant="outline" onClick={() => { const end = new Date(); const start = new Date(end); start.setDate(start.getDate() - 6); setFrom(localDate(start)); setTo(localDate(end)); }}><CalendarDays />{t("reports.lastSevenDays")}</Button>
    </div>
    {invalidRange ? <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("reports.invalidRange")}</div> : null}
    {query.isError ? <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("common.error")}</div> : null}
    <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <ReportCard icon={Wallet} title={t("reports.recordedPayments")} value={money(summary?.gross ?? 0, staff.restaurant.currency)} loading={query.isPending} />
      <ReportCard icon={RotateCcw} title={t("reports.refundsRecorded")} value={money(summary?.refunds ?? 0, staff.restaurant.currency)} loading={query.isPending} />
      <ReportCard icon={Coins} title={t("reports.netRecorded")} value={money(summary?.net ?? 0, staff.restaurant.currency)} loading={query.isPending} />
      <ReportCard icon={ShoppingBag} title={t("reports.paidOrders")} value={String(summary?.paidOrders ?? 0)} loading={query.isPending} />
    </div>
    <div className="grid gap-6 xl:grid-cols-2">
      <section className="min-w-0">
        <h2 className="mb-3 font-display text-lg font-semibold">{t("reports.dailyActivity")}</h2>
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <Table><TableHeader><TableRow><TableHead>{t("reports.date")}</TableHead><TableHead className="text-right">{t("reports.payments")}</TableHead><TableHead className="text-right">{t("reports.refunds")}</TableHead><TableHead className="text-right">{t("reports.net")}</TableHead></TableRow></TableHeader><TableBody>
            {query.isPending ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">{t("common.loading")}</TableCell></TableRow>
            : !summary?.daily.length ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">{t("reports.noActivity")}</TableCell></TableRow>
            : summary.daily.map(([date, value]) => <TableRow key={date}><TableCell>{dayLabel(date, lang)}</TableCell><TableCell className="text-right">{money(value.payments, staff.restaurant.currency)}</TableCell><TableCell className="text-right">{money(value.refunds, staff.restaurant.currency)}</TableCell><TableCell className="text-right font-semibold">{money(value.payments - value.refunds, staff.restaurant.currency)}</TableCell></TableRow>)}
          </TableBody></Table>
        </div>
      </section>
      <section>
        <h2 className="mb-3 font-display text-lg font-semibold">{t("reports.paymentMethods")}</h2>
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {query.isPending ? <p className="p-8 text-sm text-muted-foreground">{t("common.loading")}</p>
          : !summary?.methods.length ? <p className="p-8 text-center text-sm text-muted-foreground">{t("reports.noPayments")}</p>
          : <div className="divide-y divide-border">{summary.methods.map(([method, amount]) => <div key={method} className="flex items-center justify-between gap-3 p-4"><span className="font-medium">{t(msg("reports.method." + method))}</span><span className="font-semibold">{money(amount, staff.restaurant.currency)}</span></div>)}</div>}
        </div>
        <h2 className="mb-3 mt-6 font-display text-lg font-semibold">{t("reports.ordersOverview")}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <SmallMetric title={t("reports.ordersCreated")} value={summary?.totalOrders ?? 0} />
          <SmallMetric title={t("reports.paidOrders")} value={summary?.paidOrders ?? 0} />
          <SmallMetric title={t("reports.cancelledOrders")} value={summary?.cancelledOrders ?? 0} />
        </div>
      </section>
    </div>
    <section className="mt-6">
      <h2 className="mb-3 font-display text-lg font-semibold">{t("reports.topItems")}</h2>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <Table><TableHeader><TableRow><TableHead>{t("reports.menuItem")}</TableHead><TableHead className="text-right">{t("reports.quantitySold")}</TableHead><TableHead className="text-right">{t("reports.itemValue")}</TableHead></TableRow></TableHeader><TableBody>
          {query.isPending ? <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">{t("common.loading")}</TableCell></TableRow>
          : !summary?.topItems.length ? <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">{t("reports.noItems")}</TableCell></TableRow>
          : summary.topItems.map(([name, value]) => <TableRow key={name}><TableCell className="font-medium">{name}</TableCell><TableCell className="text-right">{value.quantity}</TableCell><TableCell className="text-right font-semibold">{money(value.value, staff.restaurant.currency)}</TableCell></TableRow>)}
        </TableBody></Table>
      </div>
    </section>
    <p className="mt-4 text-xs text-muted-foreground">{t("reports.disclaimer")}</p>
  </>;
}

function ReportCard({ icon: Icon, title, value, loading }: { icon: typeof Wallet; title: string; value: string; loading: boolean }) {
  return <Card><CardHeader className="flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle><Icon className="size-4 text-muted-foreground" /></CardHeader><CardContent><p className="font-display text-2xl font-semibold">{loading ? "—" : value}</p></CardContent></Card>;
}
function SmallMetric({ title, value }: { title: string; value: number }) {
  return <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{title}</p><p className="mt-1 font-display text-2xl font-semibold">{value}</p></CardContent></Card>;
}
