import { useMemo, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AlertTriangle, ChefHat, Clock3, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
      return {
        orders: (orderResult.data ?? []) as unknown as Order[],
        items,
        tables: (tableResult.data ?? []) as DiningTable[],
      } satisfies Queue;
    },
  });

  const queue = queueQuery.data ?? { orders: [], items: [], tables: [] };
  const tableLabels = useMemo(() => new Map(queue.tables.map((table) => [table.id, table.label])), [queue.tables]);
  const itemsByOrder = useMemo(() => {
    const grouped = new Map<string, Item[]>();
    for (const item of queue.items) {
      const items = grouped.get(item.order_id) ?? [];
      items.push(item);
      grouped.set(item.order_id, items);
    }
    return grouped;
  }, [queue.items]);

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
    onError: () => toast.error(t("kitchen.updateFailed")),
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
  const currentOrderIds = new Set(currentItems.map((item) => item.order_id));
  const currentOrders = queue.orders
    .filter((order) => currentOrderIds.has(order.id))
    .sort((a, b) => (a.submitted_at ?? a.created_at).localeCompare(b.submitted_at ?? b.created_at));

  return (
    <>
      <PageHeader
        title={t("kitchen.title")}
        description={t("kitchen.description")}
        action={<Button variant="outline" size="lg" onClick={() => void queueQuery.refetch()} disabled={queueQuery.isFetching}><RefreshCw />{t("kitchen.refresh")}</Button>}
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Metric icon={ChefHat} label={t("kitchen.incomingTab")} value={submittedCount} active={activeTab === "incoming"} onClick={() => setActiveTab("incoming")} />
        <Metric icon={Clock3} label={t("kitchen.preparingTab")} value={preparingCount} active={activeTab === "preparing"} onClick={() => setActiveTab("preparing")} />
        <Metric icon={ChefHat} label={t("kitchen.readyTab")} value={readyCount} active={activeTab === "ready"} onClick={() => setActiveTab("ready")} />
      </div>

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={t("kitchen.queueTabs")}>
        {([
          ["incoming", t("kitchen.incomingTab"), submittedCount],
          ["preparing", t("kitchen.preparingTab"), preparingCount],
          ["ready", t("kitchen.readyTab"), readyCount],
        ] as const).map(([tab, label, count]) => (
          <Button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            variant={activeTab === tab ? "default" : "outline"}
            size="lg"
            className="min-h-11"
            onClick={() => setActiveTab(tab)}
          >
            {label}<Badge variant={activeTab === tab ? "secondary" : "outline"}>{count}</Badge>
          </Button>
        ))}
      </div>

      {queueQuery.isError ? (
        <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("common.error")}</div>
      ) : null}

      {queueQuery.isPending ? (
        <div className="rounded-lg border border-border bg-card p-10 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
      ) : currentOrders.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-6 py-16 text-center">
          <ChefHat className="mx-auto mb-3 size-10 text-muted-foreground" />
          <h2 className="font-display text-lg font-semibold">{t("kitchen.emptyTab")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("kitchen.emptyTabHint")}</p>
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {currentOrders.map((order) => (
            <Card key={order.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CardTitle className="font-display text-lg">{t("kitchen.order")} #{order.id.slice(0, 8).toUpperCase()}</CardTitle>
                    <CardDescription className="mt-1">
                      {tableLabels.get(order.dining_table_id ?? "") ?? t("kitchen.tableUnknown")}
                      {" · "}{t("kitchen.receivedAt")} {formatTime(order.submitted_at ?? order.created_at, lang)}
                    </CardDescription>
                  </div>
                  <Badge variant="secondary">{t(msg("orders.status." + order.status))}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {(itemsByOrder.get(order.id) ?? [])
                  .filter((item) => tabItems[activeTab].includes(item.kitchen_status))
                  .map((item) => (
                    <div key={item.id} className="rounded-lg border border-border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-lg font-semibold">{item.quantity} × {item.item_name}</p>
                          {item.notes ? <p className="mt-1 text-sm text-muted-foreground">{t("kitchen.waiterNote")}: {item.notes}</p> : null}
                          {item.kitchen_note ? <p className="mt-1 text-sm text-destructive">{t("kitchen.kitchenNote")}: {item.kitchen_note}</p> : null}
                        </div>
                        <Badge variant={item.kitchen_status === "issue_reported" ? "destructive" : item.kitchen_status === "ready" ? "default" : "secondary"}>
                          {t(msg("orders.itemStatus." + item.kitchen_status))}
                        </Badge>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {item.kitchen_status === "submitted" ? (
                          <Button size="lg" className="min-h-11" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "preparing" })}>{t("kitchen.startPreparing")}</Button>
                        ) : null}
                        {item.kitchen_status === "preparing" ? (
                          <Button size="lg" className="min-h-11" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "ready" })}>{t("kitchen.markReady")}</Button>
                        ) : null}
                        {item.kitchen_status === "issue_reported" ? (
                          <>
                            <Button size="lg" variant="outline" className="min-h-11" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "preparing" })}>{t("kitchen.resumePreparing")}</Button>
                            <Button size="lg" className="min-h-11" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: item.id, status: "ready" })}>{t("kitchen.markReady")}</Button>
                          </>
                        ) : null}
                        {activeTab !== "ready" ? (
                          <Button size="lg" variant="outline" className="min-h-11" onClick={() => { setIssueItem(item); setIssueNote(""); }}>
                            <AlertTriangle />{t("kitchen.reportIssue")}
                          </Button>
                        ) : (
                          <p className="self-center text-sm text-muted-foreground">{t("kitchen.waitingForWaiter")}</p>
                        )}
                      </div>
                    </div>
                  ))}
              </CardContent>
            </Card>
          ))}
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

function Metric({
  icon: Icon,
  label,
  value,
  active,
  onClick,
}: {
  icon: typeof ChefHat;
  label: string;
  value: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className={"rounded-xl text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring " + (active ? "ring-2 ring-primary" : "")}>
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
          <Icon className="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent><p className="font-display text-2xl font-semibold">{value}</p></CardContent>
      </Card>
    </button>
  );
}
