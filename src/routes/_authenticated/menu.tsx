import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { Check, Minus, Pencil, Plus, Search, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

const db = supabase as unknown as SupabaseClient;
interface MenuItem {
  id: string;
  restaurant_id: string;
  name: string;
  description: string | null;
  category: string | null;
  price: number;
  image_url: string | null;
  is_available: boolean;
  is_active: boolean;
}
interface MenuFormValues {
  id?: string;
  name: string;
  description: string;
  category: string;
  price: number;
  image_url: string | null;
}
interface DiningTable {
  id: string;
  label: string;
  is_active: boolean;
}

export const Route = createFileRoute("/_authenticated/menu")({
  head: () => ({ meta: [{ title: "Menu · Restaurant Sales & Orders" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/menu")) throw redirect({ to: "/dashboard" });
  },
  component: MenuPage,
});

function formatPrice(amount: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
}

function MenuPage() {
  const staff = useStaff();
  const { t } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isOwner = staff.role === "owner";
  const queryKey = ["menu-items", staff.restaurant.id] as const;

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [price, setPrice] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, number>>({});
  const [selectionOpen, setSelectionOpen] = useState(false);
  const [selectedTableId, setSelectedTableId] = useState("");
  const [orderNotes, setOrderNotes] = useState("");

  const menuQuery = useQuery({
    queryKey,
    queryFn: async () => {
      let request = db.from("menu_items").select("*").eq("restaurant_id", staff.restaurant.id);
      if (!isOwner) request = request.eq("is_active", true).eq("is_available", true);
      const { data, error } = await request.order("category").order("name");
      if (error) throw error;
      return (data ?? []) as MenuItem[];
    },
  });

  const tablesQuery = useQuery({
    queryKey: ["menu-order-tables", staff.restaurant.id],
    enabled: !isOwner,
    queryFn: async () => {
      const { data, error } = await db
        .from("dining_tables")
        .select("id,label,is_active")
        .eq("restaurant_id", staff.restaurant.id)
        .eq("is_active", true)
        .order("label");
      if (error) throw error;
      return (data ?? []) as DiningTable[];
    },
  });

  const items = menuQuery.data ?? [];
  const categories = useMemo(
    () => [...new Set(items.map((item) => item.category?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b)),
    [items],
  );
  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter((item) => {
      const matchesText = !query || item.name.toLowerCase().includes(query) || (item.description ?? "").toLowerCase().includes(query);
      return matchesText && (categoryFilter === "all" || item.category === categoryFilter);
    });
  }, [items, search, categoryFilter]);

  const selectedLines = useMemo<Array<{ item: MenuItem; quantity: number }>>(
    () => items.flatMap((item) => {
      const quantity = selectedQuantities[item.id] ?? 0;
      return quantity > 0 ? [{ item, quantity }] : [];
    }),
    [items, selectedQuantities],
  );
  const selectedItemCount = selectedLines.reduce((sum, line) => sum + line.quantity, 0);
  const selectedTotal = selectedLines.reduce((sum, line) => sum + line.item.price * line.quantity, 0);
  const activeTables = tablesQuery.data ?? [];

  function changeQuantity(itemId: string, change: number) {
    setSelectedQuantities((current) => {
      const next = Math.max(0, (current[itemId] ?? 0) + change);
      const updated = { ...current };
      if (next === 0) delete updated[itemId];
      else updated[itemId] = next;
      return updated;
    });
  }

  const createSelectionOrder = useMutation({
    mutationFn: async () => {
      if (!selectedTableId) throw new Error(t("orders.tableRequired"));
      if (selectedLines.length === 0) throw new Error(t("orders.atLeastOneItem"));
      if (selectedLines.some((line) => !Number.isSafeInteger(line.quantity) || line.quantity < 1)) {
        throw new Error(t("orders.invalidQuantity"));
      }
      const orderResult = await db.from("orders").insert({
        restaurant_id: staff.restaurant.id,
        dining_table_id: selectedTableId,
        created_by: staff.userId,
        notes: orderNotes.trim() || null,
      }).select("id").single();
      if (orderResult.error) throw orderResult.error;

      const orderId = String(orderResult.data.id);
      const itemResult = await db.from("order_items").insert(
        selectedLines.map(({ item, quantity }) => ({
          order_id: orderId,
          restaurant_id: staff.restaurant.id,
          menu_item_id: item.id,
          quantity,
          notes: null,
        })),
      );
      if (itemResult.error) throw itemResult.error;

      const statusResult = await db.from("orders")
        .update({ status: "awaiting_payment" })
        .eq("id", orderId)
        .eq("restaurant_id", staff.restaurant.id);
      return { orderId, warning: Boolean(statusResult.error) };
    },
    onSuccess: async ({ warning }) => {
      await qc.invalidateQueries({ queryKey: ["orders", staff.restaurant.id] });
      setSelectedQuantities({});
      setSelectedTableId("");
      setOrderNotes("");
      setSelectionOpen(false);
      toast[warning ? "error" : "success"](
        warning ? t("orders.createdNeedsAttention") : t("orders.created"),
      );
      await navigate({ to: "/orders" });
    },
    onError: (error: Error) => toast.error(error.message || t("common.error")),
  });

  const saveItem = useMutation({
    mutationFn: async (values: MenuFormValues) => {
      const payload = {
        name: values.name.trim(),
        description: values.description.trim() || null,
        category: values.category.trim() || null,
        price: values.price,
        image_url: values.image_url,
      };
      const result = values.id
        ? await db.from("menu_items").update(payload).eq("id", values.id).eq("restaurant_id", staff.restaurant.id)
        : await db.from("menu_items").insert({ ...payload, restaurant_id: staff.restaurant.id });
      if (result.error) throw result.error;
    },
    onSuccess: async (_, values) => {
      await qc.invalidateQueries({ queryKey });
      toast.success(values.id ? t("menu.updated") : t("menu.created"));
      closeDialog();
    },
    onError: (error: Error) => toast.error(error.message || t("common.error")),
  });

  const setAvailability = useMutation({
    mutationFn: async ({ id, available }: { id: string; available: boolean }) => {
      const { error } = await db.from("menu_items").update({ is_available: available }).eq("id", id).eq("restaurant_id", staff.restaurant.id);
      if (error) throw error;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey }); toast.success(t("menu.availabilityUpdated")); },
    onError: () => toast.error(t("common.error")),
  });

  const setActivation = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await db.from("menu_items").update({ is_active: active }).eq("id", id).eq("restaurant_id", staff.restaurant.id);
      if (error) throw error;
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey }); toast.success(t("menu.activationUpdated")); },
    onError: () => toast.error(t("common.error")),
  });

  function resetForm() {
    setEditingItem(null);
    setName("");
    setDescription("");
    setCategory("");
    setPrice("");
    setImageUrl("");
  }
  function closeDialog() {
    setDialogOpen(false);
    resetForm();
  }
  function openCreateDialog() {
    resetForm();
    setDialogOpen(true);
  }
  function openEditDialog(item: MenuItem) {
    setEditingItem(item);
    setName(item.name);
    setDescription(item.description ?? "");
    setCategory(item.category ?? "");
    setPrice(String(item.price));
    setImageUrl(item.image_url ?? "");
    setDialogOpen(true);
  }
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedPrice = Number(price);
    if (!Number.isSafeInteger(parsedPrice) || parsedPrice < 0) {
      toast.error(t("menu.invalidPrice"));
      return;
    }
    if (!name.trim()) {
      toast.error(t("menu.nameRequired"));
      return;
    }
    if (imageUrl.trim() && !/^https?:\/\/\S+$/i.test(imageUrl.trim())) {
      toast.error(t("menu.invalidImageUrl"));
      return;
    }
    saveItem.mutate({
      ...(editingItem ? { id: editingItem.id } : {}),
      name,
      description,
      category,
      price: parsedPrice,
      image_url: imageUrl.trim() || null,
    });
  }

  const activeCount = items.filter((item) => item.is_active).length;
  const availableCount = items.filter((item) => item.is_active && item.is_available).length;

  return (
    <>
      <PageHeader
        title={t(isOwner ? "menu.title" : "menu.availableTitle")}
        description={t(isOwner ? "menu.description" : "menu.availableDescription")}
        action={isOwner ? <Button size="lg" onClick={openCreateDialog}><Plus />{t("menu.add")}</Button> : undefined}
      />

      {isOwner ? (
        <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span>{t("menu.totalItems")}: <strong className="font-semibold text-foreground">{items.length}</strong></span>
          <span>{t("menu.activeItems")}: <strong className="font-semibold text-foreground">{activeCount}</strong></span>
          <span>{t("menu.availableItems")}: <strong className="font-semibold text-foreground">{availableCount}</strong></span>
        </div>
      ) : (
        <div className="mb-4 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">{t("menu.waiterSelectionHint")}</div>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={t("menu.search")} placeholder={t("menu.search")} value={search} onChange={(event) => setSearch(event.target.value)} className="h-11 pl-9" />
        </div>
        <select aria-label={t("menu.categoryFilter")} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="h-11 rounded-md border border-input bg-background px-3 text-sm sm:w-56">
          <option value="all">{t("menu.allCategories")}</option>
          {categories.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>

      {menuQuery.isPending ? (
        <div className="rounded-lg border border-border bg-card p-10 text-center text-muted-foreground">{t("common.loading")}</div>
      ) : menuQuery.isError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-5 text-sm">{t("common.error")} <Button variant="outline" size="sm" className="ml-2" onClick={() => void menuQuery.refetch()}>{t("common.retry")}</Button></div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-6 py-14 text-center">
          <UtensilsCrossed className="mx-auto mb-3 size-9 text-muted-foreground" />
          <p className="font-medium">{items.length === 0 ? t(isOwner ? "menu.empty" : "menu.noAvailableForWaiter") : t("menu.noResults")}</p>
          {isOwner && items.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">{t("menu.emptyHint")}</p> : null}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => (
            <Card key={item.id} className="overflow-hidden">
              {item.image_url ? <img src={item.image_url} alt={item.name} className="h-36 w-full object-cover" loading="lazy" /> : <div className="flex h-32 items-center justify-center bg-muted"><UtensilsCrossed className="size-9 text-muted-foreground" /></div>}
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-base">{item.name}</CardTitle>
                    {item.category ? <p className="mt-1 text-xs text-muted-foreground">{item.category}</p> : null}
                  </div>
                  <p className="shrink-0 font-semibold">{formatPrice(item.price, staff.restaurant.currency)}</p>
                </div>
                {item.description ? <p className="text-sm text-muted-foreground">{item.description}</p> : null}
              </CardHeader>
              <CardContent className="space-y-3">
                {isOwner ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Switch checked={item.is_active} disabled={setActivation.isPending} onCheckedChange={(active) => setActivation.mutate({ id: item.id, active })} aria-label={t("menu.activation") + ": " + item.name} />
                        <span className="text-sm">{item.is_active ? t("menu.active") : t("menu.inactive")}</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Switch checked={item.is_available} disabled={!item.is_active || setAvailability.isPending} onCheckedChange={(available) => setAvailability.mutate({ id: item.id, available })} aria-label={t("menu.availability") + ": " + item.name} />
                        <span className="text-sm">{item.is_available ? t("menu.available") : t("menu.unavailable")}</span>
                      </div>
                    </div>
                    <div className="flex justify-end border-t border-border pt-2">
                      <Button variant="outline" size="sm" onClick={() => openEditDialog(item)}><Pencil />{t("menu.edit")}</Button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                    <Badge variant="default"><Check />{t("menu.available")}</Badge>
                    {(selectedQuantities[item.id] ?? 0) === 0 ? (
                      <Button size="sm" onClick={() => changeQuantity(item.id, 1)}>
                        <Plus />{t("orders.addItem")}
                      </Button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Button type="button" size="icon" variant="outline" aria-label={t("orders.quantity") + " - " + item.name} onClick={() => changeQuantity(item.id, -1)}><Minus /></Button>
                        <span className="min-w-6 text-center text-sm font-semibold tabular-nums">{selectedQuantities[item.id]}</span>
                        <Button type="button" size="icon" variant="outline" aria-label={t("orders.quantity") + " + " + item.name} onClick={() => changeQuantity(item.id, 1)}><Plus /></Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {!isOwner && selectedItemCount > 0 ? (
        <div className="sticky bottom-3 z-20 mt-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-3 rounded-xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="rounded-lg bg-primary/10 p-2 text-primary"><ShoppingBag className="size-5" /></div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">{selectedItemCount} {t("orders.itemsSelected")}</p>
                <p className="text-sm text-muted-foreground">{formatPrice(selectedTotal, staff.restaurant.currency)}</p>
              </div>
            </div>
            <Button className="w-full sm:w-auto" onClick={() => setSelectionOpen(true)}>
              {t("orders.waiterReview")}
            </Button>
          </div>
        </div>
      ) : null}

      {!isOwner ? (
        <Dialog open={selectionOpen} onOpenChange={setSelectionOpen}>
          <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-h-[calc(100dvh-2rem)] sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{t("orders.waiterReview")}</DialogTitle>
              <DialogDescription>{t("orders.customerSubtitle")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              {selectedLines.map(({ item, quantity }) => (
                <div key={item.id} className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-2">
                  {item.image_url ? (
                    <img src={item.image_url} alt="" className="size-14 shrink-0 rounded-md object-cover" />
                  ) : (
                    <div className="flex size-14 shrink-0 items-center justify-center rounded-md bg-muted"><UtensilsCrossed className="size-5 text-muted-foreground" /></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <p className="text-xs text-muted-foreground">{formatPrice(item.price * quantity, staff.restaurant.currency)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button type="button" size="icon" variant="outline" aria-label={t("orders.quantity") + " - " + item.name} onClick={() => changeQuantity(item.id, -1)}><Minus /></Button>
                    <span className="min-w-6 text-center text-sm font-semibold tabular-nums">{quantity}</span>
                    <Button type="button" size="icon" variant="outline" aria-label={t("orders.quantity") + " + " + item.name} onClick={() => changeQuantity(item.id, 1)}><Plus /></Button>
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-muted-foreground">{t("orders.total")}</span>
                <span className="text-lg font-semibold">{formatPrice(selectedTotal, staff.restaurant.currency)}</span>
              </div>
              <div className="space-y-2">
                <Label htmlFor="menu-order-table">{t("orders.table")}</Label>
                <select
                  id="menu-order-table"
                  value={selectedTableId}
                  onChange={(event) => setSelectedTableId(event.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  required
                >
                  <option value="">{t("orders.selectTable")}</option>
                  {activeTables.map((table) => <option key={table.id} value={table.id}>{table.label}</option>)}
                </select>
                {tablesQuery.isError ? <p className="text-xs text-destructive">{t("common.error")}</p> : null}
                {!tablesQuery.isPending && activeTables.length === 0 ? <p className="text-xs text-destructive">{t("orders.noActiveTables")}</p> : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="menu-order-notes">{t("orders.orderNotes")}</Label>
                <Textarea id="menu-order-notes" rows={2} value={orderNotes} onChange={(event) => setOrderNotes(event.target.value)} maxLength={500} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSelectionOpen(false)}>{t("common.cancel")}</Button>
              <Button
                type="button"
                disabled={!selectedTableId || activeTables.length === 0 || createSelectionOrder.isPending || tablesQuery.isPending}
                onClick={() => createSelectionOrder.mutate()}
              >
                {createSelectionOrder.isPending ? t("common.saving") : t("orders.createAndRequestPayment")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {isOwner ? (
        <Dialog open={dialogOpen} onOpenChange={(open) => open ? setDialogOpen(true) : closeDialog()}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader><DialogTitle>{editingItem ? t("menu.editTitle") : t("menu.addTitle")}</DialogTitle><DialogDescription>{t("menu.formDescription")}</DialogDescription></DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2"><Label htmlFor="menu-name">{t("menu.name")}</Label><Input id="menu-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={100} /></div>
              <div className="space-y-2"><Label htmlFor="menu-description">{t("menu.descriptionField")}</Label><Textarea id="menu-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={500} /></div>
              <div className="space-y-2"><Label htmlFor="menu-image-url">{t("menu.imageUrl")}</Label><Input id="menu-image-url" type="url" inputMode="url" placeholder="https://…" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} /></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="menu-category">{t("menu.category")}</Label><Input id="menu-category" value={category} onChange={(event) => setCategory(event.target.value)} placeholder={t("menu.categoryPlaceholder")} maxLength={60} /></div>
                <div className="space-y-2"><Label htmlFor="menu-price">{t("menu.price")} ({staff.restaurant.currency})</Label><Input id="menu-price" type="number" inputMode="numeric" min="0" step="1" value={price} onChange={(event) => setPrice(event.target.value)} required /></div>
              </div>
              <DialogFooter><Button type="button" variant="outline" onClick={closeDialog}>{t("common.cancel")}</Button><Button type="submit" disabled={saveItem.isPending}>{saveItem.isPending ? t("common.saving") : t("common.save")}</Button></DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
