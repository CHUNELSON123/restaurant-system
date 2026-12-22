import { useMemo, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AlertTriangle, ChefHat, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

const db = supabase as unknown as SupabaseClient;

type ItemStatus = "awaiting_payment" | "submitted" | "preparing" | "ready" | "issue_reported" | "served" | "cancelled";
interface Order {
  id: string;
  restaurant_id: string;
  dining_table_id: string | null;
  status: string;
  created_at: string;
  submitted_at: string | null;
}
interface Item {
  id: string;
  order_id: string;
  item_name: string;
  menu_item_id: string | null;
  menu_image_url: string | null;
  quantity: number;
  notes: string | null;
  kitchen_status: ItemStatus;
  is_paid: boolean;
  kitchen_note: string | null;
  created_at: string;
}
interface DiningTable { id: string; label: string }
interface Queue { orders: Order[]; items: Item[]; tables: DiningTable[] }
type QueueTab = "incoming" | "preparing" | "ready";
const msg = (value: string) => value as MessageKey;

export const Route = createFileRoute("/_authenticated/kitchen")({
  head: () => ({ meta: [{ title: "Kitchen · Restaurant Sales & Orders" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/kitchen")) throw redirect({ to: "/dashboard" });
  },
  component: KitchenPage,
});

function formatTime(value: string, lang: "en" | "fr") {
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function KitchenPage() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const queryKey = ["kitchen-queue", staff.restaurant.id] as const;
  const [activeTab, setActiveTab] = useState<QueueTab>("incoming");
  const [issueItem, setIssueItem] = useState<Item | null>(null);
  const [issueNote, setIssueNote] = useState("");

  const queueQuery = useQuery({
    queryKey,
    refetchInterval: 12000,
    queryFn: async () => {
      const itemResult = await db
        .from("order_items")
        .select("*")
        .eq("restaurant_id", staff.restaurant.id)
        .eq("is_paid", true)
        .in("kitchen_status", ["submitted", "preparing", "ready", "issue_reported"])
        .order("created_at", { ascending: true });
      if (itemResult.error) throw itemResult.error;
      const items = (itemResult.data ?? []) as unknown as Item[];
      const orderIds = [...new Set(items.map((item) => item.order_id))];
      if (!orderIds.length) return { orders: [], items, tables: [] } satisfies Queue;

      const [orderResult, tableResult] = await Promise.all([
        db
          .from("orders")
          .select("id,restaurant_id,dining_table_id,status,created_at,submitted_at")
          .eq("restaurant_id", staff.restaurant.id)
          .in("id", orderIds),
        db.from("dining_tables").select("id,label").eq("restaurant_id", staff.restaurant.id),
      ]);
      if (orderResult.error) throw orderResult.error;
      if (tableResult.error) throw tableResult.error;

      const menuItemIds = [...new Set(items.map((item) => item.menu_item_id).filter((id): id is string => Boolean(id)))];
      const imageResult = menuItemIds.length
        ? await db.from("menu_items").select("id,image_url").eq("restaurant_id", staff.restaurant.id).in("id", menuItemIds)
        : { data: [], error: null };
      if (imageResult.error) throw imageResult.error;
      const imagesByMenuId = new Map((imageResult.data ?? []).map((menuItem) => [menuItem.id, menuItem.image_url]));

      return {
        orders: (orderResult.data ?? []) as unknown as Order[],
        items: items.map((item) => ({
          ...item,
          menu_image_url: imagesByMenuId.get(item.menu_item_id ?? "") ?? null,
        })),
        tables: (tableResult.data ?? []) as DiningTable[],
      } satisfies Queue;
    },
  });

  const queue = queueQuery.data ?? { orders: [], items: [], tables: [] };
  const tableLabels = useMemo(() => new Map(queue.tables.map((table) => [table.id, table.label])), [queue.tables]);
  const updateStatus = useMutation({
    mutationFn: async (input: { id: string; status: ItemStatus; note?: string }) => {
      const { error } = await db.rpc("set_order_item_kitchen_status", {
        _order_item_id: input.id,
        _status: input.status,
        _kitchen_note: input.note ?? null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey });
      toast.success(t("kitchen.statusUpdated"));
    },
    onError: (error: unknown) => {
      const message =
        typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
          ? error.message
          : error instanceof Error
            ? error.message
            : t("kitchen.updateFailed");
      toast.error(message || t("kitchen.updateFailed"));
    },
  });

  function reportIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!issueItem || !issueNote.trim()) return;
    updateStatus.mutate(
      { id: issueItem.id, status: "issue_reported", note: issueNote.trim() },
      { onSuccess: () => { setIssueItem(null); setIssueNote(""); } },
    );
  }

  const submittedCount = queue.items.filter((item) => item.kitchen_status === "submitted").length;
  const preparingCount = queue.items.filter((item) => item.kitchen_status === "preparing" || item.kitchen_status === "issue_reported").length;
  const readyCount = queue.items.filter((item) => item.kitchen_status === "ready").length;

  const tabItems: Record<QueueTab, ItemStatus[]> = {
    incoming: ["submitted"],
    preparing: ["preparing", "issue_reported"],
    ready: ["ready"],
  };
  const currentItems = queue.items.filter((item) => tabItems[activeTab].includes(item.kitchen_status));
  const orderById = new Map(queue.orders.map((order) => [order.id, order]));

  return (
    <>
      <PageHeader
        title={t("kitchen.title")}
        description={t("kitchen.description")}
        action={<Button variant="outline" size="lg" onClick={() => void queueQuery.refetch()} disabled={queueQuery.isFetching}><RefreshCw />{t("kitchen.refresh")}</Button>}
      />

      <div className="mb-5 grid grid-cols-3 gap-2" role="tablist" aria-label={t("kitchen.queueTabs")}>
        {([
          ["incoming", t("kitchen.incomingTab"), submittedCount],
          ["preparing", t("kitchen.preparingTab"), preparingCount],
          ["ready", t("kitchen.readyTab"), readyCount],
        ] as const).map(([tab, label, count]) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            onClick={() => setActiveTab(tab)}
            className={"inline-flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-lg border px-2 py-2 text-center text-xs font-medium transition-colors sm:gap-2 sm:px-3 sm:text-sm " +
              (activeTab === tab ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted")}
          >
            {label}
            <span className={"min-w-6 rounded-full px-1.5 py-0.5 text-center text-xs tabular-nums " +
              (activeTab === tab ? "bg-primary-foreground/15 text-primary-foreground" : "bg-muted text-muted-foreground")}>{count}</span>
          </button>
        ))}
      </div>

      {queueQuery.isError ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
          <span>{t("common.error")}</span>
          <Button variant="outline" size="sm" onClick={() => void queueQuery.refetch()}>{t("common.retry")}</Button>
        </div>
      ) : null}

      {queueQuery.isPending ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
      ) : currentItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <ChefHat className="mx-auto mb-3 size-9 text-muted-foreground" />
          <h2 className="font-display text-base font-semibold">{t("kitchen.emptyTab")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("kitchen.emptyTabHint")}</p>
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {currentItems.map((item) => {
            const order = orderById.get(item.order_id);
            const orderTime = order?.submitted_at ?? order?.created_at ?? item.created_at;
            return (
              <article key={item.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-3 sm:flex-row sm:gap-4 sm:p-4">
                <div className="relative h-40 w-full shrink-0 overflow-hidden rounded-lg bg-muted sm:size-28">
                  <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                    <ChefHat className="size-7" />
                  </div>
                  {item.menu_image_url ? (
                    <img
                      src={item.menu_image_url}
                      alt={item.item_name}
                      loading="lazy"
                      className="absolute inset-0 size-full object-cover"
                      onError={(event) => event.currentTarget.classList.add("hidden")}
                    />
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold leading-snug">{item.item_name}</h2>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("kitchen.order")} #{item.order_id.slice(0, 8).toUpperCase()}
                      </p>
                    </div>
                    <Badge variant="secondary" className="shrink-0">× {item.quantity}</Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 text-sm">
                    <span className="font-medium">{tableLabels.get(order?.dining_table_id ?? "") ?? t("kitchen.tableUnknown")}</span>
                    <span className="text-muted-foreground">·</span>
                    <span className="text-xs text-muted-foreground">{formatTime(orderTime, lang)}</span>
                  </div>
                  {item.notes ? <p className="mt-2 text-sm text-muted-foreground">{t("kitchen.waiterNote")}: {item.notes}</p> : null}
                  {item.kitchen_note ? <p className="mt-2 rounded-md bg-destructive/5 px-2 py-1.5 text-sm text-destructive">{t("kitchen.kitchenNote")}: {item.kitchen_note}</p> : null}
                  <div className="mt-auto grid grid-cols-1 gap-2 pt-3 sm:flex sm:flex-wrap sm:items-center">
                    {item.kitchen_status === "submitted" ? (
                      <Button size="sm" className="min-h-10 w-full sm:w-auto" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "preparing" })}>{t("kitchen.startPreparing")}</Button>
                    ) : null}
                    {item.kitchen_status === "preparing" ? (
                      <Button size="sm" className="min-h-10 w-full sm:w-auto" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "ready" })}>{t("kitchen.markReady")}</Button>
                    ) : null}
                    {item.kitchen_status === "issue_reported" ? (
                      <>
                        <Button size="sm" variant="outline" className="min-h-10 w-full sm:w-auto" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "preparing" })}>{t("kitchen.resumePreparing")}</Button>
                        <Button size="sm" className="min-h-10 w-full sm:w-auto" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "ready" })}>{t("kitchen.markReady")}</Button>
                      </>
                    ) : null}
                    {activeTab !== "ready" ? (
                      <Button size="sm" variant="ghost" className="min-h-10 w-full sm:w-auto" disabled={updateStatus.isPending} onClick={() => { setIssueItem(item); setIssueNote(""); }}>
                        <AlertTriangle />{t("kitchen.reportIssue")}
                      </Button>
                    ) : (
                      <p className="text-center text-xs text-muted-foreground sm:text-left">{t("kitchen.waitingForWaiter")}</p>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(issueItem)} onOpenChange={(open) => !open ? setIssueItem(null) : undefined}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("kitchen.reportIssueTitle")}</DialogTitle><DialogDescription>{issueItem?.item_name ?? ""}</DialogDescription></DialogHeader>
          <form onSubmit={reportIssue} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="kitchen-issue-note">{t("kitchen.issueNote")}</Label><Textarea id="kitchen-issue-note" required rows={3} value={issueNote} onChange={(event) => setIssueNote(event.target.value)} maxLength={500} /></div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIssueItem(null)}>{t("common.cancel")}</Button>
              <Button type="submit" size="lg" disabled={!issueNote.trim() || updateStatus.isPending}>{t("kitchen.sendIssue")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

