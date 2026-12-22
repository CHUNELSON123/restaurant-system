import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { Coins, FileText, RotateCcw, Search, Wallet } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

type Payment = Database["public"]["Tables"]["payments"]["Row"];
type RefundBase = Database["public"]["Tables"]["refunds"]["Row"];
type RefundStatus = "pending" | "completed" | "rejected";
type Refund = RefundBase & {
  status: RefundStatus;
  processed_at: string | null;
  processed_by: string | null;
};
const db = supabase as unknown as SupabaseClient;
const msg = (value: string) => value as MessageKey;

export const Route = createFileRoute("/_authenticated/payments")({
  head: () => ({
    meta: [
      { title: "Payments · Restaurant Sales & Orders" },
      { name: "description", content: "Payment and refund history for your restaurant." },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/payments")) throw redirect({ to: "/dashboard" });
  },
  component: PaymentsPage,
});

function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDate(value: string, language: "en" | "fr") {
  return new Intl.DateTimeFormat(language === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function paymentMethodLabel(method: Payment["method"], t: (key: MessageKey) => string) {
  switch (method) {
    case "cash":
      return t("payments.cash");
    case "mobile_money":
      return t("payments.mobileMoney");
    case "card":
      return t("payments.card");
    default:
      return t("payments.other");
  }
}

function PaymentsPage() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const queryClient = useQueryClient();
  const isOwner = staff.role === "owner";
  const [search, setSearch] = useState("");
  const [refundPayment, setRefundPayment] = useState<Payment | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundOpen, setRefundOpen] = useState(false);

  const paymentsQuery = useQuery({
    queryKey: ["payments-ledger", staff.restaurant.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select("*")
        .eq("restaurant_id", staff.restaurant.id)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data as Payment[];
    },
  });

  const refundsQuery = useQuery({
    queryKey: ["refunds-ledger", staff.restaurant.id],
    enabled: isOwner,
    queryFn: async () => {
      const { data, error } = await db
        .from("refunds")
        .select("*")
        .eq("restaurant_id", staff.restaurant.id)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as Refund[];
    },
  });

  const profilesQuery = useQuery({
    queryKey: ["payment-staff-names", staff.restaurant.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id,full_name")
        .eq("restaurant_id", staff.restaurant.id);
      if (error) throw error;
      return data;
    },
  });

  const payments = paymentsQuery.data ?? [];
  const refunds = refundsQuery.data ?? [];
  const profiles = profilesQuery.data ?? [];
  const profileNames = useMemo(
    () => new Map(profiles.map((profile) => [profile.id, profile.full_name])),
    [profiles],
  );
  const refundsByPayment = useMemo(() => {
    const totals = new Map<string, number>();
    for (const refund of refunds) {
      if (refund.status !== "rejected") {
        totals.set(refund.payment_id, (totals.get(refund.payment_id) ?? 0) + refund.amount);
      }
    }
    return totals;
  }, [refunds]);

  const filteredPayments = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return payments;
    return payments.filter((payment) =>
      payment.id.toLowerCase().includes(query) ||
      payment.order_id.toLowerCase().includes(query) ||
      (payment.external_reference ?? "").toLowerCase().includes(query) ||
      payment.method.toLowerCase().includes(query),
    );
  }, [payments, search]);

  const refundMutation = useMutation({
    mutationFn: async (input: { payment: Payment; amount: number; reason: string }) => {
      const { error } = await db.from("refunds").insert({
        restaurant_id: staff.restaurant.id,
        order_id: input.payment.order_id,
        payment_id: input.payment.id,
        amount: input.amount,
        reason: input.reason.trim(),
        refunded_by: staff.userId,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["refunds-ledger", staff.restaurant.id] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-refunds-today", staff.restaurant.id] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-orders", staff.restaurant.id] }),
      ]);
      toast.success(t("payments.pendingRefundRecorded"));
      closeRefundDialog();
    },
    onError: (error: Error) => toast.error(error.message || t("payments.refundFailed")),
  });

  const finalizeRefund = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "completed" | "rejected" }) => {
      const { error } = await db.from("refunds").update({ status }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["refunds-ledger", staff.restaurant.id] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-refunds-today", staff.restaurant.id] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-orders", staff.restaurant.id] }),
      ]);
      toast.success(t("payments.refundStatusUpdated"));
    },
    onError: (error: Error) => toast.error(error.message || t("payments.refundFailed")),
  });

  function closeRefundDialog() {
    setRefundOpen(false);
    setRefundPayment(null);
    setRefundAmount("");
    setRefundReason("");
  }

  function openRefundDialog(payment: Payment) {
    setRefundPayment(payment);
    setRefundAmount(String(payment.amount - (refundsByPayment.get(payment.id) ?? 0)));
    setRefundReason("");
    setRefundOpen(true);
  }

  function submitRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!refundPayment) return;
    const amount = Number(refundAmount);
    const alreadyRefunded = refundsByPayment.get(refundPayment.id) ?? 0;
    const remaining = refundPayment.amount - alreadyRefunded;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remaining) {
      toast.error(t("payments.invalidRefundAmount"));
      return;
    }
    if (!refundReason.trim()) {
      toast.error(t("payments.refundReasonRequired"));
      return;
    }
    refundMutation.mutate({ payment: refundPayment, amount, reason: refundReason });
  }

  const grossAmount = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const refundedAmount = refunds
    .filter((refund) => refund.status === "completed")
    .reduce((sum, refund) => sum + refund.amount, 0);
  const pendingRefundAmount = refunds
    .filter((refund) => refund.status === "pending")
    .reduce((sum, refund) => sum + refund.amount, 0);

  return (
    <>
      <PageHeader title={t("payments.title")} description={t("payments.description")} />

      {(paymentsQuery.isError || profilesQuery.isError || (isOwner && refundsQuery.isError)) ? (
        <div className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          {t("common.error")}
        </div>
      ) : null}

      <div className={"mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 " + (isOwner ? "xl:grid-cols-3" : "")}>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Wallet className="size-4" />{t("payments.recentPayments")}
            </CardTitle>
          </CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{payments.length}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Coins className="size-4" />{t("payments.grossAmountShown")}
            </CardTitle>
          </CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{formatMoney(grossAmount, staff.restaurant.currency)}</p></CardContent>
        </Card>
        {isOwner ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <RotateCcw className="size-4" />{t("payments.completedRefunds")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="font-display text-2xl font-semibold">{formatMoney(refundedAmount, staff.restaurant.currency)}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("payments.pendingRefunds")}: {formatMoney(pendingRefundAmount, staff.restaurant.currency)}</p>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t("payments.search")}
            placeholder={t("payments.search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-9"
          />
        </div>
        <Badge variant="secondary" className="w-fit">{t("payments.latestLimit")}</Badge>
      </div>

      <section className="mb-8">
        <div className="mb-3 flex items-center gap-2">
          <Wallet className="size-4 text-muted-foreground" />
          <h2 className="font-display text-lg font-semibold">{t("payments.paymentHistory")}</h2>
        </div>
        <div className="grid gap-3 xl:hidden">
          {paymentsQuery.isPending ? (
            <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
          ) : paymentsQuery.isError ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("common.error")}</div>
          ) : filteredPayments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("payments.noPayments")}</div>
          ) : filteredPayments.map((payment) => {
            const refunded = refundsByPayment.get(payment.id) ?? 0;
            const remaining = payment.amount - refunded;
            return (
              <article key={payment.id} className="min-w-0 rounded-xl border border-border bg-card p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-semibold">#{payment.order_id.slice(0, 8).toUpperCase()}</p>
                    <p className="mt-1 text-sm font-medium">{paymentMethodLabel(payment.method, t)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatDate(payment.created_at, lang)}</p>
                  </div>
                  <p className="shrink-0 text-right text-sm font-semibold">{formatMoney(payment.amount, staff.restaurant.currency)}</p>
                </div>
                <div className="mt-3 grid gap-1 text-xs text-muted-foreground">
                  <p className="break-all">{t("payments.reference")}: {payment.external_reference || "—"}</p>
                  <p>{t("payments.recordedBy")}: {profileNames.get(payment.recorded_by) ?? "—"}</p>
                </div>
                {isOwner ? (
                  <Button size="sm" variant="outline" className="mt-3 w-full" disabled={remaining <= 0 || paymentsQuery.isPending || refundsQuery.isPending} onClick={() => openRefundDialog(payment)}>
                    <RotateCcw />{t("payments.recordRefund")}
                  </Button>
                ) : null}
              </article>
            );
          })}
        </div>
        <div className="hidden overflow-hidden rounded-lg border border-border bg-card xl:block">
          <Table className="min-w-[760px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("payments.date")}</TableHead>
                <TableHead>{t("payments.order")}</TableHead>
                <TableHead>{t("payments.method")}</TableHead>
                <TableHead>{t("payments.reference")}</TableHead>
                <TableHead>{t("payments.recordedBy")}</TableHead>
                <TableHead className="text-right">{t("payments.amount")}</TableHead>
                {isOwner ? <TableHead className="text-right">{t("payments.actions")}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {paymentsQuery.isPending ? (
                <TableRow>
                  <TableCell colSpan={isOwner ? 7 : 6} className="py-10 text-center text-muted-foreground">
                    {t("common.loading")}
                  </TableCell>
                </TableRow>
              ) : filteredPayments.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={isOwner ? 7 : 6} className="py-10 text-center">
                    <FileText className="mx-auto mb-2 size-7 text-muted-foreground" />
                    <p className="font-medium">{t("payments.noPayments")}</p>
                  </TableCell>
                </TableRow>
              ) : (
                filteredPayments.map((payment) => {
                  const refunded = refundsByPayment.get(payment.id) ?? 0;
                  const remaining = payment.amount - refunded;
                  return (
                    <TableRow key={payment.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatDate(payment.created_at, lang)}</TableCell>
                      <TableCell className="font-mono text-xs">#{payment.order_id.slice(0, 8).toUpperCase()}</TableCell>
                      <TableCell>{paymentMethodLabel(payment.method, t)}</TableCell>
                      <TableCell className="max-w-40 truncate text-sm text-muted-foreground">{payment.external_reference || "—"}</TableCell>
                      <TableCell>{profileNames.get(payment.recorded_by) ?? "—"}</TableCell>
                      <TableCell className="text-right font-semibold">{formatMoney(payment.amount, staff.restaurant.currency)}</TableCell>
                      {isOwner ? (
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={remaining <= 0 || paymentsQuery.isPending || refundsQuery.isPending}
                            onClick={() => openRefundDialog(payment)}
                          >
                            <RotateCcw className="size-3" />{t("payments.recordRefund")}
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      {isOwner ? (
        <section>
          <div className="mb-3 flex items-center gap-2">
            <RotateCcw className="size-4 text-muted-foreground" />
            <h2 className="font-display text-lg font-semibold">{t("payments.refundHistory")}</h2>
          </div>
          <div className="grid gap-3 xl:hidden">
            {refundsQuery.isPending ? (
              <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
            ) : refundsQuery.isError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("common.error")}</div>
            ) : refunds.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("payments.noRefunds")}</div>
            ) : refunds.map((refund) => (
              <article key={refund.id} className="min-w-0 rounded-xl border border-border bg-card p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-semibold">#{refund.order_id.slice(0, 8).toUpperCase()}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatDate(refund.created_at, lang)}</p>
                  </div>
                  <p className="shrink-0 text-sm font-semibold">{formatMoney(refund.amount, staff.restaurant.currency)}</p>
                </div>
                <p className="mt-3 break-words text-sm">{refund.reason}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <Badge variant={refund.status === "completed" ? "default" : refund.status === "rejected" ? "destructive" : "secondary"}>
                    {t(msg("payments.refundStatus." + refund.status))}
                  </Badge>
                  <p className="text-xs text-muted-foreground">
                    {refund.processed_at ? formatDate(refund.processed_at, lang) : t("payments.awaitingExternalReturn")}
                  </p>
                </div>
                {refund.status === "pending" ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button size="sm" className="w-full" disabled={finalizeRefund.isPending} onClick={() => finalizeRefund.mutate({ id: refund.id, status: "completed" })}>
                      {t("payments.markCompleted")}
                    </Button>
                    <Button size="sm" variant="outline" className="w-full" disabled={finalizeRefund.isPending} onClick={() => finalizeRefund.mutate({ id: refund.id, status: "rejected" })}>
                      {t("payments.rejectRefund")}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t("payments.processedBy")}: {profileNames.get(refund.processed_by ?? "") ?? "—"}
                  </p>
                )}
              </article>
            ))}
          </div>
          <div className="hidden overflow-hidden rounded-lg border border-border bg-card xl:block">
            <Table className="min-w-[680px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("payments.date")}</TableHead>
                  <TableHead>{t("payments.order")}</TableHead>
                  <TableHead>{t("payments.reason")}</TableHead>
                  <TableHead>{t("payments.refundedBy")}</TableHead>
                  <TableHead>{t("payments.refundStatusLabel")}</TableHead>
                  <TableHead>{t("payments.processedAt")}</TableHead>
                  <TableHead className="text-right">{t("payments.amount")}</TableHead>
                  <TableHead className="text-right">{t("payments.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {refundsQuery.isPending ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      {t("common.loading")}
                    </TableCell>
                  </TableRow>
                ) : refunds.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      {t("payments.noRefunds")}
                    </TableCell>
                  </TableRow>
                ) : (
                  refunds.map((refund) => (
                    <TableRow key={refund.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatDate(refund.created_at, lang)}</TableCell>
                      <TableCell className="font-mono text-xs">#{refund.order_id.slice(0, 8).toUpperCase()}</TableCell>
                      <TableCell className="max-w-sm">{refund.reason}</TableCell>
                      <TableCell>{profileNames.get(refund.refunded_by) ?? "—"}</TableCell>
                      <TableCell>
                        <Badge variant={refund.status === "completed" ? "default" : refund.status === "rejected" ? "destructive" : "secondary"}>
                          {t(msg("payments.refundStatus." + refund.status))}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{refund.processed_at ? formatDate(refund.processed_at, lang) : "—"}</TableCell>
                      <TableCell className="text-right font-semibold">{formatMoney(refund.amount, staff.restaurant.currency)}</TableCell>
                      <TableCell className="text-right">
                        {refund.status === "pending" ? (
                          <div className="flex justify-end gap-2">
                            <Button size="sm" disabled={finalizeRefund.isPending} onClick={() => finalizeRefund.mutate({ id: refund.id, status: "completed" })}>{t("payments.markCompleted")}</Button>
                            <Button size="sm" variant="outline" disabled={finalizeRefund.isPending} onClick={() => finalizeRefund.mutate({ id: refund.id, status: "rejected" })}>{t("payments.rejectRefund")}</Button>
                          </div>
                        ) : "—"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}

      <Dialog
        open={refundOpen}
        onOpenChange={(open) => open ? setRefundOpen(true) : closeRefundDialog()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("payments.refundTitle")}</DialogTitle>
            <DialogDescription>{t("payments.refundPendingDescription")}</DialogDescription>
          </DialogHeader>
          {refundPayment ? (
            <form onSubmit={submitRefund} className="space-y-4">
              <div className="rounded-lg bg-muted p-3 text-sm">
                <p className="font-medium">#{refundPayment.order_id.slice(0, 8).toUpperCase()}</p>
                <p className="mt-1 text-muted-foreground">
                  {t("payments.paymentAmount")}: {formatMoney(refundPayment.amount, staff.restaurant.currency)}
                </p>
                <p className="text-muted-foreground">
                  {t("payments.remainingRefundable")}: {formatMoney(refundPayment.amount - (refundsByPayment.get(refundPayment.id) ?? 0), staff.restaurant.currency)}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="refund-amount">
                  {t("payments.refundAmount")} ({staff.restaurant.currency})
                </Label>
                <Input
                  id="refund-amount"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={refundPayment.amount - (refundsByPayment.get(refundPayment.id) ?? 0)}
                  step="1"
                  required
                  value={refundAmount}
                  onChange={(event) => setRefundAmount(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="refund-reason">{t("payments.reason")}</Label>
                <Textarea
                  id="refund-reason"
                  rows={3}
                  required
                  maxLength={500}
                  value={refundReason}
                  onChange={(event) => setRefundReason(event.target.value)}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeRefundDialog}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" disabled={refundMutation.isPending}>
                  {refundMutation.isPending ? t("common.saving") : t("payments.confirmRefund")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
