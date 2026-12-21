import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AlertTriangle, ChefHat, Clock3, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";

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
interface Order { id: string; restaurant_id: string; dining_table_id: string | null; status: string; created_at: string; submitted_at: string | null }
interface Item { id: string; order_id: string; item_name: string; quantity: number; notes: string | null; kitchen_status: ItemStatus; is_paid: boolean; kitchen_note: string | null; created_at: string }
interface DiningTable { id: string; label: string }
interface Queue { orders: Order[]; items: Item[]; tables: DiningTable[] }
const msg = (value: string) => value as MessageKey;

export const Route = createFileRoute("/_authenticated/kitchen")({
  head: () => ({ meta: [{ title: "Kitchen · Restaurant Sales & Orders" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: ({ context }) => { if (!canAccess(context.staff.role, "/kitchen")) throw redirect({ to: "/dashboard" }); },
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
  const [issueItem, setIssueItem] = useState<Item | null>(null);
  const [issueNote, setIssueNote] = useState("");

  const queueQuery = useQuery({
    queryKey,
    refetchInterval: 15000,
    queryFn: async () => {
      const itemResult = await db.from("order_items").select("*").eq("restaurant_id", staff.restaurant.id).eq("is_paid", true).in("kitchen_status", ["submitted", "preparing", "ready", "issue_reported"]).order("created_at");
      if (itemResult.error) throw itemResult.error;
      const items = (itemResult.data ?? []) as Item[];
      const ids = [...new Set(items.map((item) => item.order_id))];
      if (!ids.length) return { orders: [], items, tables: [] } satisfies Queue;
      const [orderResult, tableResult] = await Promise.all([
        db.from("orders").select("id,restaurant_id,dining_table_id,status,created_at,submitted_at").eq("restaurant_id", staff.restaurant.id).in("id", ids),
        db.from("dining_tables").select("id,label").eq("restaurant_id", staff.restaurant.id),
      ]);
      if (orderResult.error) throw orderResult.error;
      if (tableResult.error) throw tableResult.error;
      return { orders: (orderResult.data ?? []) as Order[], items, tables: (tableResult.data ?? []) as DiningTable[] } satisfies Queue;
    },
  });
  const queue = queueQuery.data ?? { orders: [], items: [], tables: [] };
  const labels = useMemo(() => new Map(queue.tables.map((x) => [x.id, x.label])), [queue.tables]);
  const itemsByOrder = useMemo(() => {
    const grouped = new Map<string, Item[]>();
    queue.items.forEach((item) => { const list = grouped.get(item.order_id) ?? []; list.push(item); grouped.set(item.order_id, list); });
    return grouped;
  }, [queue.items]);

  const updateStatus = useMutation({
    mutationFn: async (input: { id: string; status: ItemStatus; note?: string }) => {
      if (staff.role === "kitchen_staff") {
        const { error } = await db.rpc("set_order_item_kitchen_status", { _order_item_id: input.id, _status: input.status, _kitchen_note: input.note ?? null });
        if (error) throw error;
      } else {
        const { error } = await db.from("order_items").update({ kitchen_status: input.status, ...(input.note ? { kitchen_note: input.note } : {}) }).eq("id", input.id).eq("restaurant_id", staff.restaurant.id);
        if (error) throw error;
      }
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey }); toast.success(t("kitchen.statusUpdated")); },
    onError: () => toast.error(t("kitchen.updateFailed")),
  });
  function reportIssue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!issueItem || !issueNote.trim()) return;
    updateStatus.mutate({ id: issueItem.id, status: "issue_reported", note: issueNote.trim() }, {
      onSuccess: () => { setIssueItem(null); setIssueNote(""); },
    });
  }
  const count = (status: ItemStatus) => queue.items.filter((x) => x.kitchen_status === status).length;

  return <>
    <PageHeader title={t("kitchen.title")} description={t("kitchen.description")} action={<Button variant="outline" onClick={() => void queueQuery.refetch()} disabled={queueQuery.isFetching}><RefreshCw />{t("kitchen.refresh")}</Button>} />
    <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric icon={ChefHat} label={t("kitchen.newItems")} value={count("submitted")} />
      <Metric icon={Clock3} label={t("kitchen.preparingItems")} value={count("preparing")} />
      <Metric icon={ChefHat} label={t("kitchen.readyItems")} value={count("ready")} />
      <Metric icon={AlertTriangle} label={t("kitchen.issues")} value={count("issue_reported")} />
    </div>
    {queueQuery.isError ? <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("common.error")}</div> : null}
    {queueQuery.isPending ? <div className="rounded-lg border border-border bg-card p-10 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
    : queue.orders.length === 0 ? <div className="rounded-lg border border-dashed border-border bg-card px-6 py-16 text-center"><ChefHat className="mx-auto mb-3 size-10 text-muted-foreground" /><h2 className="font-display text-lg font-semibold">{t("kitchen.empty")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("kitchen.emptyHint")}</p></div>
    : <div className="grid gap-4 xl:grid-cols-2">{[...queue.orders].sort((a,b)=>(a.submitted_at??a.created_at).localeCompare(b.submitted_at??b.created_at)).map((order) => <Card key={order.id}>
      <CardHeader className="pb-3"><div className="flex items-start justify-between gap-3"><div><CardTitle className="font-display text-lg">{t("kitchen.order")} #{order.id.slice(0,8).toUpperCase()}</CardTitle><CardDescription className="mt-1">{labels.get(order.dining_table_id ?? "") ?? t("kitchen.tableUnknown")} · {t("kitchen.receivedAt")} {formatTime(order.submitted_at ?? order.created_at, lang)}</CardDescription></div><Badge variant="secondary">{t(msg("orders.status."+order.status))}</Badge></div></CardHeader>
      <CardContent className="space-y-3">{(itemsByOrder.get(order.id) ?? []).map((item) => <div key={item.id} className="rounded-lg border border-border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="font-semibold">{item.quantity} × {item.item_name}</p>{item.notes ? <p className="mt-1 text-sm text-muted-foreground">{t("kitchen.waiterNote")}: {item.notes}</p> : null}{item.kitchen_note ? <p className="mt-1 text-sm text-destructive">{t("kitchen.kitchenNote")}: {item.kitchen_note}</p> : null}</div><Badge variant={item.kitchen_status==="issue_reported"?"destructive":item.kitchen_status==="ready"?"default":"secondary"}>{t(msg("orders.itemStatus."+item.kitchen_status))}</Badge></div>
        <div className="mt-3 flex flex-wrap gap-2">
          {item.kitchen_status==="submitted" ? <Button size="sm" disabled={updateStatus.isPending} onClick={()=>updateStatus.mutate({id:item.id,status:"preparing"})}>{t("kitchen.startPreparing")}</Button> : null}
          {item.kitchen_status==="preparing" ? <Button size="sm" disabled={updateStatus.isPending} onClick={()=>updateStatus.mutate({id:item.id,status:"ready"})}>{t("kitchen.markReady")}</Button> : null}
          {item.kitchen_status==="issue_reported" ? <><Button size="sm" variant="outline" disabled={updateStatus.isPending} onClick={()=>updateStatus.mutate({id:item.id,status:"preparing"})}>{t("kitchen.resumePreparing")}</Button><Button size="sm" disabled={updateStatus.isPending} onClick={()=>updateStatus.mutate({id:item.id,status:"ready"})}>{t("kitchen.markReady")}</Button></> : null}
          {["submitted","preparing","ready"].includes(item.kitchen_status) ? <Button size="sm" variant="outline" onClick={()=>{setIssueItem(item);setIssueNote("");}}><AlertTriangle />{t("kitchen.reportIssue")}</Button> : null}
        </div>
      </div>)}</CardContent>
    </Card>)}</div>}
    <Dialog open={Boolean(issueItem)} onOpenChange={(open)=>!open?setIssueItem(null):undefined}><DialogContent><DialogHeader><DialogTitle>{t("kitchen.reportIssueTitle")}</DialogTitle><DialogDescription>{issueItem?.item_name ?? ""}</DialogDescription></DialogHeader><form onSubmit={reportIssue} className="space-y-4"><div className="space-y-2"><Label htmlFor="kitchen-issue-note">{t("kitchen.issueNote")}</Label><Textarea id="kitchen-issue-note" required rows={3} value={issueNote} onChange={(e)=>setIssueNote(e.target.value)} maxLength={500} /></div><DialogFooter><Button type="button" variant="outline" onClick={()=>setIssueItem(null)}>{t("common.cancel")}</Button><Button type="submit" disabled={!issueNote.trim()||updateStatus.isPending}>{t("kitchen.sendIssue")}</Button></DialogFooter></form></DialogContent></Dialog>
  </>;
}
function Metric({ icon: Icon, label, value }: { icon: typeof ChefHat; label: string; value: number }) {
  return <Card><CardHeader className="flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle><Icon className="size-4 text-muted-foreground" /></CardHeader><CardContent><p className="font-display text-2xl font-semibold">{value}</p></CardContent></Card>;
}
