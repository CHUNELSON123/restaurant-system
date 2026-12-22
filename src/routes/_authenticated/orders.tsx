import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { Check, Eye, Minus, Plus, Search, Trash2, UtensilsCrossed, Wallet } from "lucide-react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

const db = supabase as unknown as SupabaseClient;
type Status = "draft" | "awaiting_payment" | "submitted" | "preparing" | "ready" | "served" | "cancelled";
type ItemStatus = "awaiting_payment" | "submitted" | "preparing" | "ready" | "issue_reported" | "served" | "cancelled";
type Method = "cash" | "mobile_money";
type Provider = "mtn" | "orange";
interface Order { id: string; restaurant_id: string; dining_table_id: string | null; created_by: string; status: Status; payment_status: string; total_amount: number; notes: string | null; created_at: string }
interface Item { id: string; order_id: string; item_name: string; unit_price: number; quantity: number; line_total: number; notes: string | null; kitchen_status: ItemStatus; is_paid: boolean; order_change_id: string | null; kitchen_note: string | null }
interface DiningTable { id: string; label: string; is_active: boolean }
interface MenuItem { id: string; name: string; description: string | null; price: number; category: string | null; is_available: boolean; is_active: boolean; image_url: string | null }
interface Payment { id: string; amount: number; method: Method; mobile_money_provider: Provider | null; order_change_id: string | null; external_reference: string | null; recorded_by: string; created_at: string }
interface Change { id: string; change_type: string; changed_by: string | null; details: Record<string, unknown>; created_at: string }
interface Details { order: Order; items: Item[]; payments: Payment[]; changes: Change[] }
interface DraftLine { id: number; menuId: string; qty: string; notes: string }

export const Route = createFileRoute("/_authenticated/orders")({
  head: () => ({ meta: [{ title: "Orders · Restaurant Sales & Orders" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: ({ context }) => { if (!canAccess(context.staff.role, "/orders")) throw redirect({ to: "/dashboard" }); },
  component: OrdersPage,
});

function money(value: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}
function dateTime(value: string, lang: "en" | "fr") {
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
function statusVariant(value: string): "default" | "secondary" | "destructive" {
  if (["ready", "served", "paid"].includes(value)) return "default";
  if (["cancelled", "refunded"].includes(value)) return "destructive";
  return "secondary";
}
const msg = (value: string) => value as MessageKey;

function OrdersPage() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const restaurantId = staff.restaurant.id;
  const ordersKey = ["orders", restaurantId] as const;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [customerMode, setCustomerMode] = useState(false);
  const [guestMenuSearch, setGuestMenuSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tableId, setTableId] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [draftLines, setDraftLines] = useState<DraftLine[]>([{ id: 1, menuId: "", qty: "1", notes: "" }]);
  const [nextLineId, setNextLineId] = useState(2);
  const [addMenuId, setAddMenuId] = useState("");
  const [addQty, setAddQty] = useState("1");
  const [addNotes, setAddNotes] = useState("");
  const [payTarget, setPayTarget] = useState<{ changeId: string | null; due: number } | null>(null);
  const [openPaymentWhenLoaded, setOpenPaymentWhenLoaded] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<Method>("cash");
  const [provider, setProvider] = useState<Provider>("mtn");
  const [reference, setReference] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const ordersQuery = useQuery({
    queryKey: ordersKey,
    queryFn: async () => {
      const { data, error } = await db.from("orders").select("*").eq("restaurant_id", restaurantId).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as Order[];
    },
  });
  const tablesQuery = useQuery({
    queryKey: ["order-tables", restaurantId],
    queryFn: async () => {
      const { data, error } = await db.from("dining_tables").select("id,label,is_active").eq("restaurant_id", restaurantId).order("label");
      if (error) throw error;
      return (data ?? []) as DiningTable[];
    },
  });
  const menuQuery = useQuery({
    queryKey: ["order-menu", restaurantId],
    queryFn: async () => {
      const { data, error } = await db.from("menu_items").select("id,name,description,price,category,is_available,is_active,image_url").eq("restaurant_id", restaurantId).eq("is_active", true).eq("is_available", true).order("category").order("name");
      if (error) throw error;
      return (data ?? []) as MenuItem[];
    },
  });
  const profilesQuery = useQuery({
    queryKey: ["order-profile-names", restaurantId],
    queryFn: async () => {
      const { data, error } = await db.from("profiles").select("id,full_name").eq("restaurant_id", restaurantId);
      if (error) throw error;
      return (data ?? []) as { id: string; full_name: string }[];
    },
  });
  const detailQuery = useQuery({
    queryKey: ["order-details", selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () => {
      if (!selectedId) throw new Error("No order selected");
      const [o, i, p, c] = await Promise.all([
        db.from("orders").select("*").eq("id", selectedId).eq("restaurant_id", restaurantId).single(),
        db.from("order_items").select("*").eq("order_id", selectedId).eq("restaurant_id", restaurantId).order("created_at"),
        db.from("payments").select("*").eq("order_id", selectedId).eq("restaurant_id", restaurantId).order("created_at"),
        db.from("order_changes").select("id,change_type,changed_by,details,created_at").eq("order_id", selectedId).eq("restaurant_id", restaurantId).order("created_at", { ascending: false }).limit(40),
      ]);
      if (o.error) throw o.error;
      if (i.error) throw i.error;
      if (p.error) throw p.error;
      if (c.error) throw c.error;
      return { order: o.data as Order, items: (i.data ?? []) as Item[], payments: (p.data ?? []) as Payment[], changes: (c.data ?? []) as Change[] } satisfies Details;
    },
  });

  const orders = ordersQuery.data ?? [];
  const tables = tablesQuery.data ?? [];
  const activeTables = tables.filter((x) => x.is_active);
  const menu = menuQuery.data ?? [];
  const details = detailQuery.data;
  const profileNames = useMemo(
    () => new Map((profilesQuery.data ?? []).map((profile) => [profile.id, profile.full_name])),
    [profilesQuery.data],
  );
  const isWaiter = staff.role === "waiter";
  const isOwner = staff.role === "owner";
  const tableLabels = useMemo(() => new Map(tables.map((x) => [x.id, x.label])), [tables]);
  const draftTotal = useMemo(() => draftLines.reduce((sum, line) => {
    const item = menu.find((candidate) => candidate.id === line.menuId);
    return sum + (item?.price ?? 0) * Math.max(0, Number(line.qty) || 0);
  }, 0), [draftLines, menu]);
  const draftItemCount = useMemo(() => draftLines.reduce((sum, line) => sum + Math.max(0, Number(line.qty) || 0), 0), [draftLines]);
  const guestMenuItems = useMemo(() => {
    const query = guestMenuSearch.trim().toLowerCase();
    return menu.filter((item) =>
      !query ||
      item.name.toLowerCase().includes(query) ||
      (item.description ?? "").toLowerCase().includes(query) ||
      (item.category ?? "").toLowerCase().includes(query)
    );
  }, [menu, guestMenuSearch]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => (statusFilter === "all" || o.status === statusFilter) &&
      (!q || o.id.toLowerCase().includes(q) || (tableLabels.get(o.dining_table_id ?? "") ?? "").toLowerCase().includes(q)));
  }, [orders, search, statusFilter, tableLabels]);

  const initialDue = useMemo(() => {
    if (!details) return 0;
    const total = details.items.filter((x) => x.order_change_id === null && x.kitchen_status !== "cancelled").reduce((s, x) => s + x.line_total, 0);
    const paid = details.payments.filter((x) => x.order_change_id === null).reduce((s, x) => s + x.amount, 0);
    return Math.max(0, total - paid);
  }, [details]);
  const additionalGroups = useMemo(() => {
    if (!details) return [] as { id: string; name: string; due: number }[];
    const groups = new Map<string, Item[]>();
    details.items.filter((x) => !x.is_paid && x.order_change_id && x.kitchen_status !== "cancelled").forEach((item) => {
      const group = groups.get(item.order_change_id!) ?? [];
      group.push(item);
      groups.set(item.order_change_id!, group);
    });
    return [...groups.entries()].map(([id, items]) => {
      const total = items.reduce((s, x) => s + x.line_total, 0);
      const paid = details.payments.filter((x) => x.order_change_id === id).reduce((s, x) => s + x.amount, 0);
      return { id, name: items.map((x) => x.item_name).join(", "), due: Math.max(0, total - paid) };
    }).filter((x) => x.due > 0);
  }, [details]);

  const createOrder = useMutation({
    mutationFn: async () => {
      if (!tableId) throw new Error(t("orders.tableRequired"));
      const lines = draftLines.filter((x) => x.menuId);
      if (!lines.length) throw new Error(t("orders.atLeastOneItem"));
      if (lines.some((x) => !Number.isSafeInteger(Number(x.qty)) || Number(x.qty) < 1)) throw new Error(t("orders.invalidQuantity"));
      const { data, error } = await db.rpc("create_waiter_order", {
        _dining_table_id: tableId,
        _notes: orderNotes.trim() || null,
        _items: lines.map((line) => ({
          menu_item_id: line.menuId,
          quantity: Number(line.qty),
          notes: line.notes.trim() || null,
        })),
      });
      if (error) throw error;
      if (!data) throw new Error(t("common.error"));
      return { id: String(data) };
    },
    onSuccess: async (result) => {
      await qc.invalidateQueries({ queryKey: ordersKey });
      setCreateOpen(false);
      setCustomerMode(false);
      setSelectedId(result.id);
      setTableId(""); setOrderNotes("");
      setDraftLines([{ id: 1, menuId: "", qty: "1", notes: "" }]); setNextLineId(2);
      toast.success(t("orders.created"));
    },
    onError: (error: Error) => toast.error(error.message || t("common.error")),
  });

  const submitDraft = useMutation({
    mutationFn: async () => {
      if (!details || details.order.status !== "draft" || details.items.length === 0) throw new Error(t("orders.cannotSubmitDraft"));
      const { error } = await db.from("orders").update({ status: "awaiting_payment" }).eq("id", details.order.id).eq("restaurant_id", restaurantId);
      if (error) throw error;
    },
    onSuccess: async () => { await refreshOrder(); toast.success(t("orders.sentForPayment")); },
    onError: () => toast.error(t("orders.submitFailed")),
  });
  const addItem = useMutation({
    mutationFn: async () => {
      if (!details || !addMenuId) throw new Error(t("orders.selectMenuItem"));
      const quantity = Number(addQty);
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error(t("orders.invalidQuantity"));
      const { error } = await db.from("order_items").insert({ order_id: details.order.id, restaurant_id: restaurantId, menu_item_id: addMenuId, quantity, notes: addNotes.trim() || null });
      if (error) throw error;
    },
    onSuccess: async () => { await refreshOrder(); setAddMenuId(""); setAddQty("1"); setAddNotes(""); toast.success(t("orders.itemAdded")); },
    onError: () => toast.error(t("orders.itemAddFailed")),
  });
  const updateQuantity = useMutation({
    mutationFn: async ({ id, quantity }: { id: string; quantity: number }) => {
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error(t("orders.invalidQuantity"));
      const { error } = await db.from("order_items").update({ quantity }).eq("id", id).eq("restaurant_id", restaurantId);
      if (error) throw error;
    },
    onSuccess: async () => { await refreshOrder(); toast.success(t("orders.itemUpdated")); },
    onError: () => toast.error(t("orders.itemUpdateFailed")),
  });
  const serveItem = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("order_items").update({ kitchen_status: "served" }).eq("id", id).eq("restaurant_id", restaurantId);
      if (error) throw error;
    },
    onSuccess: async () => { await refreshOrder(); toast.success(t("orders.itemServed")); },
    onError: () => toast.error(t("orders.itemServeFailed")),
  });
  const removeItem = useMutation({
    mutationFn: async (item: Item) => {
      if (!details) return;
      const canDelete = !item.is_paid && item.order_change_id === null && ["draft", "awaiting_payment"].includes(details.order.status);
      const result = canDelete
        ? await db.from("order_items").delete().eq("id", item.id).eq("restaurant_id", restaurantId)
        : await db.from("order_items").update({ kitchen_status: "cancelled" }).eq("id", item.id).eq("restaurant_id", restaurantId);
      if (result.error) throw result.error;
    },
    onSuccess: async () => { await refreshOrder(); toast.success(t("orders.itemRemoved")); },
    onError: () => toast.error(t("orders.itemRemoveFailed")),
  });
  const recordPayment = useMutation({
    mutationFn: async () => {
      if (!details || !payTarget) throw new Error("No payment target");
      const amount = Number(payAmount);
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > payTarget.due) throw new Error(t("orders.invalidPaymentAmount"));
      const existing = details.payments[0];
      const method = existing?.method ?? payMethod;
      const moneyProvider = method === "mobile_money" ? (existing?.mobile_money_provider ?? provider) : null;
      const { error } = await db.from("payments").insert({ restaurant_id: restaurantId, order_id: details.order.id, order_change_id: payTarget.changeId, amount, method, mobile_money_provider: moneyProvider, external_reference: reference.trim() || null, recorded_by: staff.userId });
      if (error) throw error;
    },
    onSuccess: async () => { setPayTarget(null); setPayAmount(""); setReference(""); await refreshOrder(); toast.success(t("orders.paymentRecorded")); },
    onError: () => toast.error(t("orders.paymentFailed")),
  });
  const cancelOrder = useMutation({
    mutationFn: async () => {
      if (!details || !cancelReason.trim()) throw new Error(t("orders.cancellationReasonRequired"));
      const { error } = await db.from("orders").update({ status: "cancelled", cancellation_reason: cancelReason.trim() }).eq("id", details.order.id).eq("restaurant_id", restaurantId);
      if (error) throw error;
    },
    onSuccess: async () => { setCancelOpen(false); setCancelReason(""); await refreshOrder(); toast.success(t("orders.cancelled")); },
    onError: () => toast.error(t("orders.cancelFailed")),
  });

  async function refreshOrder() {
    if (selectedId) await qc.invalidateQueries({ queryKey: ["order-details", selectedId] });
    await qc.invalidateQueries({ queryKey: ordersKey });
  }
  function newOrder() {
    setTableId("");
    setOrderNotes("");
    setDraftLines([{ id: 1, menuId: "", qty: "1", notes: "" }]);
    setNextLineId(2);
    setGuestMenuSearch("");
    setCustomerMode(false);
    setCreateOpen(true);
  }
  function addCustomerSelection(item: MenuItem) {
    const existing = draftLines.find((line) => line.menuId === item.id);
    if (existing) {
      setDraftLines((previous) => previous.map((line) => line.id === existing.id
        ? { ...line, qty: String(Number(line.qty) + 1) }
        : line));
      return;
    }
    const id = nextLineId;
    setNextLineId((value) => value + 1);
    setDraftLines((previous) => [...previous.filter((line) => line.menuId), { id, menuId: item.id, qty: "1", notes: "" }]);
  }
  function removeCustomerSelection(menuId: string) {
    setDraftLines((previous) => previous
      .map((line) => line.menuId === menuId ? { ...line, qty: String(Number(line.qty) - 1) } : line)
      .filter((line) => Number(line.qty) > 0));
  }
  function selectedQuantity(menuId: string) {
    return Number(draftLines.find((line) => line.menuId === menuId)?.qty ?? 0);
  }
  function addDraftLine() { setDraftLines((prev) => [...prev, { id: nextLineId, menuId: "", qty: "1", notes: "" }]); setNextLineId((x) => x + 1); }
  function patchLine(id: number, patch: Partial<DraftLine>) { setDraftLines((prev) => prev.map((x) => x.id === id ? { ...x, ...patch } : x)); }
  function openPayment(changeId: string | null, due: number) {
    setPayMethod(details?.payments[0]?.method ?? "cash");
    setProvider(details?.payments[0]?.mobile_money_provider ?? "mtn");
    setPayAmount(String(due)); setReference(""); setPayTarget({ changeId, due });
  }
  useEffect(() => {
    if (!openPaymentWhenLoaded || !details || details.order.id !== selectedId) return;
    if (details.order.status === "awaiting_payment" && initialDue > 0) {
      setPayMethod(details.payments[0]?.method ?? "cash");
      setProvider(details.payments[0]?.mobile_money_provider ?? "mtn");
      setPayAmount(String(initialDue));
      setReference("");
      setPayTarget({ changeId: null, due: initialDue });
    }
    setOpenPaymentWhenLoaded(false);
  }, [details, initialDue, openPaymentWhenLoaded, selectedId]);
  const closed = details ? ["served", "cancelled"].includes(details.order.status) : true;
  const canCancel = Boolean(
    details &&
    details.order.status !== "served" &&
    details.order.status !== "cancelled" &&
    ((isOwner && details.order.payment_status !== "unpaid") ||
      (isWaiter && details.order.payment_status === "unpaid"))
  );

  return <>
    <PageHeader
      title={t("orders.title")}
      description={t(isOwner ? "orders.ownerReadOnly" : "orders.description")}
      action={isWaiter ? <Button size="lg" onClick={newOrder}><Plus />{t("orders.newOrder")}</Button> : undefined}
    />
    <div className="mb-4 flex min-w-0 flex-col gap-2 sm:flex-row">
      <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label={t("orders.search")} placeholder={t("orders.search")} value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 pl-9" /></div>
      <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={t("orders.filterStatus")} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm sm:w-56">
        <option value="all">{t("orders.allStatuses")}</option>
        {(["draft", "awaiting_payment", "submitted", "preparing", "ready", "served", "cancelled"] as Status[]).map((s) => <option key={s} value={s}>{t(msg("orders.status." + s))}</option>)}
      </select>
    </div>
    <div className="grid gap-3 xl:hidden">
      {ordersQuery.isPending ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
      ) : ordersQuery.isError ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{t("common.error")}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
          <p className="font-medium">{t("orders.empty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("orders.emptyHint")}</p>
        </div>
      ) : filtered.map((order) => (
        <article key={order.id} className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4">
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-xs font-semibold">#{order.id.slice(0, 8).toUpperCase()}</p>
              <p className="mt-1 text-sm font-medium">{t("orders.table")}: {tableLabels.get(order.dining_table_id ?? "") ?? "—"}</p>
              <p className="mt-1 text-xs text-muted-foreground">{dateTime(order.created_at, lang)}</p>
            </div>
            <p className="shrink-0 text-right text-sm font-semibold">{money(order.total_amount, staff.restaurant.currency)}</p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge variant={statusVariant(order.status)}>{t(msg("orders.status." + order.status))}</Badge>
            <Badge variant={statusVariant(order.payment_status)}>{t(msg("orders.payment." + order.payment_status))}</Badge>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {isWaiter && order.status === "awaiting_payment" ? (
              <Button size="sm" className="w-full" onClick={() => { setSelectedId(order.id); setOpenPaymentWhenLoaded(true); }}>
                <Wallet />{t("orders.confirmPayment")}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" className="w-full" onClick={() => setSelectedId(order.id)}>
              <Eye />{t("orders.view")}
            </Button>
          </div>
        </article>
      ))}
    </div>

    <div className="hidden overflow-hidden rounded-lg border border-border bg-card xl:block">
      <Table className="min-w-[860px]"><TableHeader><TableRow><TableHead>{t("orders.order")}</TableHead><TableHead>{t("orders.table")}</TableHead><TableHead>{t("orders.date")}</TableHead><TableHead>{t("orders.statusLabel")}</TableHead><TableHead>{t("orders.paymentStatus")}</TableHead><TableHead className="text-right">{t("orders.total")}</TableHead><TableHead className="text-right">{t("orders.actions")}</TableHead></TableRow></TableHeader><TableBody>
        {ordersQuery.isPending ? <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">{t("common.loading")}</TableCell></TableRow>
        : ordersQuery.isError ? <TableRow><TableCell colSpan={7} className="py-10 text-center text-destructive">{t("common.error")}</TableCell></TableRow>
        : filtered.length === 0 ? <TableRow><TableCell colSpan={7} className="py-12 text-center"><p className="font-medium">{t("orders.empty")}</p><p className="mt-1 text-sm text-muted-foreground">{t("orders.emptyHint")}</p></TableCell></TableRow>
        : filtered.map((o) => <TableRow key={o.id}><TableCell className="font-mono text-xs">#{o.id.slice(0, 8).toUpperCase()}</TableCell><TableCell>{tableLabels.get(o.dining_table_id ?? "") ?? "—"}</TableCell><TableCell className="whitespace-nowrap text-sm">{dateTime(o.created_at, lang)}</TableCell><TableCell><Badge variant={statusVariant(o.status)}>{t(msg("orders.status." + o.status))}</Badge></TableCell><TableCell><Badge variant={statusVariant(o.payment_status)}>{t(msg("orders.payment." + o.payment_status))}</Badge></TableCell><TableCell className="text-right font-semibold">{money(o.total_amount, staff.restaurant.currency)}</TableCell><TableCell className="text-right">
  <div className="flex flex-wrap justify-end gap-2">
    {isWaiter && o.status === "awaiting_payment" ? (
      <Button size="sm" onClick={() => { setSelectedId(o.id); setOpenPaymentWhenLoaded(true); }}>
        <Wallet className="size-3" />{t("orders.confirmPayment")}
      </Button>
    ) : null}
    <Button size="sm" variant="outline" onClick={() => setSelectedId(o.id)}><Eye className="size-3" />{t("orders.view")}</Button>
  </div>
</TableCell></TableRow>)}
      </TableBody></Table>
    </div>

    <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (!open) setCustomerMode(false); }}>
      <DialogContent className={customerMode ? "max-h-[96dvh] h-[96dvh] overflow-hidden sm:max-w-6xl" : "max-h-[90vh] overflow-y-auto sm:max-w-3xl"}>
        {customerMode ? (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b border-border pb-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <DialogTitle className="text-xl">{t("orders.customerTitle")}</DialogTitle>
                  <DialogDescription>{t("orders.customerSubtitle")}</DialogDescription>
                </div>
                <Button type="button" variant="outline" size="lg" onClick={() => setCustomerMode(false)}>{t("orders.customerDone")}</Button>
              </div>
              <Input
                value={guestMenuSearch}
                onChange={(event) => setGuestMenuSearch(event.target.value)}
                placeholder={t("orders.customerSearch")}
                aria-label={t("orders.customerSearch")}
                className="mt-4 h-12 text-base"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-4">
              {guestMenuItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("orders.noAvailableMenu")}</div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {guestMenuItems.map((item) => {
                    const quantity = selectedQuantity(item.id);
                    return (
                      <div key={item.id} className="overflow-hidden rounded-xl border border-border bg-card">
                        {item.image_url ? (
                          <img src={item.image_url} alt={item.name} className="h-36 w-full object-cover" loading="lazy" />
                        ) : (
                          <div className="flex h-28 items-center justify-center bg-muted"><UtensilsCrossed className="size-8 text-muted-foreground" /></div>
                        )}
                        <div className="space-y-2 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold">{item.name}</p>
                              {item.description ? <p className="mt-1 text-sm text-muted-foreground">{item.description}</p> : null}
                              {item.category ? <p className="mt-1 text-xs text-muted-foreground">{item.category}</p> : null}
                            </div>
                            <p className="shrink-0 font-semibold">{money(item.price, staff.restaurant.currency)}</p>
                          </div>
                          {quantity === 0 ? (
                            <Button type="button" size="lg" className="h-12 w-full" onClick={() => addCustomerSelection(item)}>
                              <Plus />{t("orders.addToSelection")}
                            </Button>
                          ) : (
                            <div className="flex items-center justify-between gap-3 rounded-lg bg-muted p-1">
                              <Button type="button" variant="outline" size="icon" className="size-11" onClick={() => removeCustomerSelection(item.id)} aria-label={t("orders.removeOne")}><Minus /></Button>
                              <span className="min-w-8 text-center text-lg font-semibold tabular-nums">{quantity}</span>
                              <Button type="button" size="icon" className="size-11" onClick={() => addCustomerSelection(item)} aria-label={t("orders.addOne")}><Plus /></Button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div>
                <p className="font-semibold">{draftItemCount} {t("orders.itemsSelected")}</p>
                <p className="text-sm text-muted-foreground">{t("orders.estimatedTotal")}: {money(draftTotal, staff.restaurant.currency)}</p>
              </div>
              <Button type="button" size="lg" className="h-12" onClick={() => setCustomerMode(false)} disabled={draftItemCount === 0}>
                <Check />{t("orders.customerDone")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <DialogHeader><DialogTitle>{t("orders.createTitle")}</DialogTitle><DialogDescription>{t("orders.createDescription")}</DialogDescription></DialogHeader>
            <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); createOrder.mutate(); }} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3">
                <div><p className="font-medium">{t("orders.customerChoiceTitle")}</p><p className="text-sm text-muted-foreground">{t("orders.customerChoiceHint")}</p></div>
                <Button type="button" variant="outline" size="lg" onClick={() => setCustomerMode(true)}><UtensilsCrossed />{t("orders.letCustomerChoose")}</Button>
              </div>
              {draftItemCount > 0 ? (
                <div className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3"><p className="font-semibold">{t("orders.waiterReview")}</p><p className="font-semibold">{money(draftTotal, staff.restaurant.currency)}</p></div>
                  <ul className="mt-2 space-y-1 text-sm">
                    {draftLines.filter((line) => line.menuId).map((line) => {
                      const selected = menu.find((item) => item.id === line.menuId);
                      return <li key={line.id} className="flex justify-between gap-3"><span>{line.qty} × {selected?.name ?? t("orders.menuItem")}</span><span>{money((selected?.price ?? 0) * Number(line.qty), staff.restaurant.currency)}</span></li>;
                    })}
                  </ul>
                </div>
              ) : null}
              <div className="space-y-2"><Label htmlFor="order-table">{t("orders.table")}</Label><select id="order-table" required value={tableId} onChange={(event) => setTableId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"><option value="">{t("orders.selectTable")}</option>{activeTables.map((table) => <option key={table.id} value={table.id}>{table.label}</option>)}</select>{activeTables.length === 0 ? <p className="text-xs text-destructive">{t("orders.noActiveTables")}</p> : null}</div>
              <div className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-semibold">{t("orders.items")}</h3><Button type="button" size="sm" variant="outline" onClick={addDraftLine}><Plus />{t("orders.addLine")}</Button></div>
                {draftLines.map((line) => <div key={line.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_100px_40px]"><div className="space-y-1"><Label>{t("orders.menuItem")}</Label><select required value={line.menuId} onChange={(event) => patchLine(line.id, { menuId: event.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">{t("orders.selectMenuItem")}</option>{menu.map((item) => <option key={item.id} value={item.id}>{item.name} · {money(item.price, staff.restaurant.currency)}</option>)}</select></div><div className="space-y-1"><Label>{t("orders.quantity")}</Label><Input type="number" min="1" step="1" value={line.qty} onChange={(event) => patchLine(line.id, { qty: event.target.value })} /></div><div className="flex items-end"><Button type="button" variant="ghost" size="icon" disabled={draftLines.length === 1} onClick={() => setDraftLines((previous) => previous.filter((item) => item.id !== line.id))} aria-label={t("orders.removeLine")}><Trash2 /></Button></div><div className="sm:col-span-3"><Input placeholder={t("orders.itemNotes")} value={line.notes} onChange={(event) => patchLine(line.id, { notes: event.target.value })} /></div></div>)}
                {menu.length === 0 ? <p className="text-sm text-destructive">{t("orders.noAvailableMenu")}</p> : null}
              </div>
              <div className="space-y-2"><Label htmlFor="order-notes">{t("orders.orderNotes")}</Label><Textarea id="order-notes" rows={2} value={orderNotes} onChange={(event) => setOrderNotes(event.target.value)} /></div>
              <DialogFooter><Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>{t("common.cancel")}</Button><Button type="submit" size="lg" className="h-11" disabled={createOrder.isPending || activeTables.length === 0 || menu.length === 0}>{createOrder.isPending ? t("common.saving") : t("orders.createAndRequestPayment")}</Button></DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>

    <Dialog open={Boolean(selectedId)} onOpenChange={(open) => { if (!open) { setSelectedId(null); setOpenPaymentWhenLoaded(false); } }}><DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-h-[calc(100dvh-2rem)] sm:max-w-4xl">
      {detailQuery.isPending ? <p className="p-8 text-center text-muted-foreground">{t("common.loading")}</p> : detailQuery.isError || !details ? <p className="p-8 text-center text-destructive">{t("common.error")}</p> : <>
        <DialogHeader><DialogTitle>{t("orders.order")} #{details.order.id.slice(0, 8).toUpperCase()}</DialogTitle><DialogDescription>{tableLabels.get(details.order.dining_table_id ?? "") ?? "—"} · {dateTime(details.order.created_at, lang)} · {t("orders.createdBy")}: {profileNames.get(details.order.created_by) ?? "—"}</DialogDescription></DialogHeader>
        <div className="flex flex-wrap gap-2"><Badge variant={statusVariant(details.order.status)}>{t(msg("orders.status." + details.order.status))}</Badge><Badge variant={statusVariant(details.order.payment_status)}>{t(msg("orders.payment." + details.order.payment_status))}</Badge></div>
        <section className="space-y-3"><div className="flex items-center justify-between"><h3 className="font-display font-semibold">{t("orders.items")}</h3><p className="font-display text-lg font-semibold">{money(details.order.total_amount, staff.restaurant.currency)}</p></div><div className="divide-y divide-border rounded-lg border border-border">{details.items.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{t("orders.noItems")}</p> : details.items.map((item) => <OrderItemLine key={item.id} item={item} currency={staff.restaurant.currency} t={t} canEdit={isWaiter && !closed} onQuantity={(quantity) => updateQuantity.mutate({ id: item.id, quantity })} onRemove={() => removeItem.mutate(item)} onServe={() => serveItem.mutate(item.id)} busy={updateQuantity.isPending || removeItem.isPending || serveItem.isPending} />)}</div></section>
        {isWaiter && !closed ? <section className="space-y-3 rounded-lg border border-border p-4"><h3 className="font-semibold">{t("orders.addItemToOrder")}</h3><div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_90px_auto]"><select value={addMenuId} onChange={(e) => setAddMenuId(e.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm"><option value="">{t("orders.selectMenuItem")}</option>{menu.map((x) => <option key={x.id} value={x.id}>{x.name} · {money(x.price, staff.restaurant.currency)}</option>)}</select><Input type="number" min="1" step="1" value={addQty} onChange={(e) => setAddQty(e.target.value)} aria-label={t("orders.quantity")} /><Button onClick={() => addItem.mutate()} disabled={!addMenuId || addItem.isPending}><Plus />{t("orders.addItem")}</Button></div><Input placeholder={t("orders.itemNotes")} value={addNotes} onChange={(e) => setAddNotes(e.target.value)} /><p className="text-xs text-muted-foreground">{t("orders.addItemPaymentHint")}</p></section> : null}
        {isWaiter && details.order.status === "draft" && details.items.length > 0 ? <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4"><div><p className="font-medium">{t("orders.draftOrder")}</p><p className="text-sm text-muted-foreground">{t("orders.draftPaymentHint")}</p></div><Button onClick={() => submitDraft.mutate()} disabled={submitDraft.isPending}>{t("orders.sendForPayment")}</Button></section> : null}
        {isWaiter && details.order.status === "awaiting_payment" && initialDue > 0 ? <PaymentDue title={t("orders.initialPaymentDue")} due={initialDue} currency={staff.restaurant.currency} label={t("orders.confirmPayment")} onClick={() => openPayment(null, initialDue)} /> : null}
        {isWaiter && additionalGroups.length > 0 ? <section className="space-y-3"><h3 className="font-semibold">{t("orders.additionalPaymentsDue")}</h3>{additionalGroups.map((x) => <PaymentDue key={x.id} title={x.name} due={x.due} currency={staff.restaurant.currency} label={t("orders.confirmPayment")} onClick={() => openPayment(x.id, x.due)} />)}</section> : null}
        {details.payments.length > 0 ? <section className="space-y-2"><h3 className="font-semibold">{t("orders.paymentHistory")}</h3><div className="divide-y divide-border rounded-lg border border-border">{details.payments.map((p) => <div key={p.id} className="flex items-center justify-between gap-3 p-3 text-sm"><div><p className="font-medium">{p.method === "cash" ? t("orders.cash") : t("orders.mobileMoney") + " · " + (p.mobile_money_provider ?? "").toUpperCase()}</p><p className="text-xs text-muted-foreground">{dateTime(p.created_at, lang)}</p>{p.external_reference ? <p className="text-xs text-muted-foreground">{p.external_reference}</p> : null}<p className="text-xs text-muted-foreground">{t("orders.confirmedBy")}: {profileNames.get(p.recorded_by) ?? "—"}</p></div><p className="font-semibold">{money(p.amount, staff.restaurant.currency)}</p></div>)}</div></section> : null}
        {details.changes.length > 0 ? <section className="space-y-2"><h3 className="font-semibold">{t("orders.changeHistory")}</h3><div className="divide-y divide-border rounded-lg border border-border">{details.changes.map((c) => {
          const itemName = typeof c.details["item_name"] === "string" ? c.details["item_name"] : null;
          const transition = typeof c.details["from"] === "string" && typeof c.details["to"] === "string" ? `${c.details["from"]} → ${c.details["to"]}` : null;
          const quantityChange = typeof c.details["quantity_from"] === "number" && typeof c.details["quantity_to"] === "number" ? `${c.details["quantity_from"]} → ${c.details["quantity_to"]}` : null;
          const summary = [itemName, transition, quantityChange].filter(Boolean).join(" · ");
          const refundDue = typeof c.details["refund_amount_due"] === "number" ? c.details["refund_amount_due"] : 0;
          const refundReview = c.details["refund_review_required"] === true;
          return <div key={c.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><p className="font-medium">{t(msg("orders.change." + c.change_type))}</p>{summary ? <p className="mt-1 break-words text-muted-foreground">{summary}</p> : null}{refundReview ? <p className="mt-1 text-xs font-medium text-destructive">{t("orders.refundReviewRequired")}: {money(refundDue, staff.restaurant.currency)}</p> : null}<p className="mt-1 text-xs text-muted-foreground">{t("orders.changedBy")}: {profileNames.get(c.changed_by ?? "") ?? "—"}</p></div><span className="shrink-0 text-xs text-muted-foreground">{dateTime(c.created_at, lang)}</span></div>;
        })}</div></section> : null}
        {details.order.notes ? <p className="text-sm text-muted-foreground">{t("orders.orderNotes")}: {details.order.notes}</p> : null}
        <DialogFooter className="flex-wrap"><Button type="button" variant="outline" onClick={() => void refreshOrder()}>{t("common.retry")}</Button>{canCancel ? <Button type="button" variant="destructive" onClick={() => setCancelOpen(true)}>{t("orders.cancelOrder")}</Button> : null}</DialogFooter>
      </>}
    </DialogContent></Dialog>

    <Dialog open={Boolean(payTarget)} onOpenChange={(open) => !open ? setPayTarget(null) : undefined}><DialogContent><DialogHeader><DialogTitle>{t("orders.confirmExternalPayment")}</DialogTitle><DialogDescription>{t("orders.paymentExternalHint")}</DialogDescription></DialogHeader>
      {payTarget ? <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); recordPayment.mutate(); }}><div className="rounded-lg bg-muted p-3"><p className="text-sm text-muted-foreground">{t("orders.remainingBalance")}</p><p className="font-display text-xl font-semibold">{money(payTarget.due, staff.restaurant.currency)}</p></div>
        <div className="space-y-2"><Label htmlFor="payment-amount">{t("orders.amount")} ({staff.restaurant.currency})</Label><Input id="payment-amount" type="number" min="1" max={payTarget.due} step="1" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="payment-method">{t("orders.paymentMethod")}</Label><select id="payment-method" value={details?.payments[0]?.method ?? payMethod} onChange={(e) => setPayMethod(e.target.value as Method)} disabled={Boolean(details?.payments.length)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"><option value="cash">{t("orders.cash")}</option><option value="mobile_money">{t("orders.mobileMoney")}</option></select></div>
        {(details?.payments[0]?.method ?? payMethod) === "mobile_money" ? <div className="space-y-2"><Label htmlFor="payment-provider">{t("orders.mobileMoneyProvider")}</Label><select id="payment-provider" value={details?.payments[0]?.mobile_money_provider ?? provider} onChange={(e) => setProvider(e.target.value as Provider)} disabled={Boolean(details?.payments.length)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"><option value="mtn">MTN Mobile Money</option><option value="orange">Orange Money</option></select></div> : null}
        <div className="space-y-2"><Label htmlFor="payment-reference">{t("orders.externalReference")}</Label><Input id="payment-reference" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} /></div>
        <DialogFooter><Button type="button" variant="outline" onClick={() => setPayTarget(null)}>{t("common.cancel")}</Button><Button type="submit" disabled={recordPayment.isPending}>{recordPayment.isPending ? t("common.saving") : t("orders.confirmPayment")}</Button></DialogFooter>
      </form> : null}
    </DialogContent></Dialog>

    <Dialog open={cancelOpen} onOpenChange={setCancelOpen}><DialogContent><DialogHeader><DialogTitle>{t("orders.cancelOrder")}</DialogTitle><DialogDescription>{t("orders.cancelReasonHint")}</DialogDescription></DialogHeader><form onSubmit={(e) => { e.preventDefault(); cancelOrder.mutate(); }} className="space-y-4"><div className="space-y-2"><Label htmlFor="cancel-reason">{t("orders.cancellationReason")}</Label><Textarea id="cancel-reason" required rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={500} /></div><DialogFooter><Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>{t("common.cancel")}</Button><Button type="submit" variant="destructive" disabled={cancelOrder.isPending}>{t("orders.confirmCancellation")}</Button></DialogFooter></form></DialogContent></Dialog>
  </>;
}

function PaymentDue({ title, due, currency, label, onClick }: { title: string; due: number; currency: string; label: string; onClick: () => void }) {
  const { t } = useI18n();
  return <div className="grid grid-cols-1 gap-3 rounded-lg border border-border p-3 sm:flex sm:items-center sm:justify-between sm:p-4"><div className="min-w-0"><p className="font-medium">{title}</p><p className="text-sm text-muted-foreground">{t("orders.paymentDue")}: {money(due, currency)}</p></div><Button className="w-full sm:w-auto" onClick={onClick}><Wallet />{label}</Button></div>;
}
function OrderItemLine({ item, currency, t, canEdit, onQuantity, onRemove, onServe, busy }: {
  item: Item; currency: string; t: (key: MessageKey) => string; canEdit: boolean;
  onQuantity: (q: number) => void; onRemove: () => void; onServe: () => void; busy: boolean;
}) {
  const [qty, setQty] = useState(String(item.quantity));
  useEffect(() => setQty(String(item.quantity)), [item.quantity]);
  const active = !["served", "cancelled"].includes(item.kitchen_status);
  return <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="font-medium">{item.item_name}</p><Badge variant={item.is_paid ? "default" : "secondary"}>{item.is_paid ? t("orders.paid") : t("orders.unpaid")}</Badge><Badge variant={statusVariant(item.kitchen_status)}>{t(msg("orders.itemStatus." + item.kitchen_status))}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{money(item.unit_price, currency)} × {item.quantity} = {money(item.line_total, currency)}</p>{item.notes ? <p className="mt-1 text-xs text-muted-foreground">{item.notes}</p> : null}{item.kitchen_note ? <p className="mt-1 text-xs text-destructive">{t("orders.kitchenNote")}: {item.kitchen_note}</p> : null}</div>
    <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">{canEdit && item.is_paid && active ? <div className="flex items-center gap-1"><Input aria-label={t("orders.quantity")} className="h-8 w-16" type="number" min="1" max={item.quantity} step="1" value={qty} onChange={(e) => setQty(e.target.value)} /><Button size="sm" variant="outline" disabled={busy || !Number.isSafeInteger(Number(qty)) || Number(qty) < 1 || Number(qty) > item.quantity || Number(qty) === item.quantity} onClick={() => onQuantity(Number(qty))}>{t("orders.update")}</Button></div> : null}{canEdit && item.is_paid && item.kitchen_status === "ready" ? <Button size="sm" disabled={busy} onClick={onServe}>{t("orders.serve")}</Button> : null}{canEdit && active ? <Button size="icon" variant="ghost" disabled={busy} onClick={onRemove} aria-label={t("orders.removeItem")}><Trash2 /></Button> : null}</div>
  </div>;
}
