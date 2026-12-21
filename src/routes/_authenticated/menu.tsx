import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { Pencil, Plus, Search, UtensilsCrossed } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useI18n } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

type MenuItem = Database["public"]["Tables"]["menu_items"]["Row"];

interface MenuFormValues {
  id?: string;
  name: string;
  description: string;
  category: string;
  price: number;
}

export const Route = createFileRoute("/_authenticated/menu")({
  head: () => ({
    meta: [
      { title: "Menu · Restaurant Sales & Orders" },
      { name: "description", content: "Manage your restaurant menu." },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/menu")) throw redirect({ to: "/dashboard" });
  },
  component: MenuPage,
});

function formatPrice(amount: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function MenuPage() {
  const staff = useStaff();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const queryKey = ["menu-items", staff.restaurant.id] as const;

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [price, setPrice] = useState("");

  const {
    data: items = [],
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("menu_items")
        .select("*")
        .eq("restaurant_id", staff.restaurant.id)
        .order("category", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      return data;
    },
  });

  const categories = useMemo(
    () =>
      [...new Set(items.map((item) => item.category?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [items],
  );

  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter((item) => {
      const matchesSearch =
        !query ||
        item.name.toLowerCase().includes(query) ||
        (item.description ?? "").toLowerCase().includes(query);
      const matchesCategory = categoryFilter === "all" || item.category === categoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [items, search, categoryFilter]);

  const saveItem = useMutation({
    mutationFn: async (values: MenuFormValues) => {
      const payload = {
        name: values.name.trim(),
        description: values.description.trim() || null,
        category: values.category.trim() || null,
        price: values.price,
      };

      const result = values.id
        ? await supabase
            .from("menu_items")
            .update(payload)
            .eq("id", values.id)
            .eq("restaurant_id", staff.restaurant.id)
        : await supabase.from("menu_items").insert({
            ...payload,
            restaurant_id: staff.restaurant.id,
          });

      if (result.error) throw result.error;
    },
    onSuccess: async (_, values) => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success(values.id ? t("menu.updated") : t("menu.created"));
      closeDialog();
    },
    onError: () => toast.error(t("common.error")),
  });

  const setAvailability = useMutation({
    mutationFn: async ({ id, available }: { id: string; available: boolean }) => {
      const { error } = await supabase
        .from("menu_items")
        .update({ is_available: available })
        .eq("id", id)
        .eq("restaurant_id", staff.restaurant.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success(t("menu.availabilityUpdated"));
    },
    onError: () => toast.error(t("common.error")),
  });

  function resetForm() {
    setEditingItem(null);
    setName("");
    setDescription("");
    setCategory("");
    setPrice("");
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
    saveItem.mutate({
      ...(editingItem ? { id: editingItem.id } : {}),
      name,
      description,
      category,
      price: parsedPrice,
    });
  }

  return (
    <>
      <PageHeader
        title={t("menu.title")}
        description={t("menu.description")}
        action={
          <Button onClick={openCreateDialog}>
            <Plus />
            {t("menu.add")}
          </Button>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{t("menu.totalItems")}</CardTitle>
          </CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{items.length}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{t("menu.availableItems")}</CardTitle>
          </CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{items.filter((item) => item.is_available).length}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{t("menu.categories")}</CardTitle>
          </CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{categories.length}</p></CardContent>
        </Card>
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t("menu.search")}
            placeholder={t("menu.search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-9"
          />
        </div>
        <select
          aria-label={t("menu.categoryFilter")}
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm sm:w-56"
        >
          <option value="all">{t("menu.allCategories")}</option>
          {categories.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("menu.item")}</TableHead>
              <TableHead>{t("menu.category")}</TableHead>
              <TableHead>{t("menu.price")}</TableHead>
              <TableHead>{t("menu.availability")}</TableHead>
              <TableHead className="text-right">{t("menu.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isPending ? (
              <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">{t("common.loading")}</TableCell></TableRow>
            ) : isError ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center">
                  <p className="mb-3 text-sm text-muted-foreground">{t("common.error")}</p>
                  <Button variant="outline" size="sm" onClick={() => void refetch()}>{t("common.retry")}</Button>
                </TableCell>
              </TableRow>
            ) : filteredItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-12 text-center">
                  <UtensilsCrossed className="mx-auto mb-3 size-8 text-muted-foreground" />
                  <p className="font-medium">{items.length === 0 ? t("menu.empty") : t("menu.noResults")}</p>
                  {items.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">{t("menu.emptyHint")}</p> : null}
                </TableCell>
              </TableRow>
            ) : (
              filteredItems.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="min-w-52">
                    <div className="font-medium">{item.name}</div>
                    {item.description ? <p className="mt-1 max-w-md text-xs text-muted-foreground">{item.description}</p> : null}
                  </TableCell>
                  <TableCell>{item.category || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="whitespace-nowrap font-medium">{formatPrice(item.price, staff.restaurant.currency)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={item.is_available}
                        disabled={setAvailability.isPending}
                        onCheckedChange={(available) => setAvailability.mutate({ id: item.id, available })}
                        aria-label={t("menu.availability") + ": " + item.name}
                      />
                      <Badge variant={item.is_available ? "default" : "secondary"}>
                        {item.is_available ? t("menu.available") : t("menu.unavailable")}
                      </Badge>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" onClick={() => openEditDialog(item)} aria-label={t("menu.edit") + " " + item.name}>
                      <Pencil />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={(open) => open ? setDialogOpen(true) : closeDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingItem ? t("menu.editTitle") : t("menu.addTitle")}</DialogTitle>
            <DialogDescription>{t("menu.formDescription")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="menu-name">{t("menu.name")}</Label>
              <Input id="menu-name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={100} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="menu-description">{t("menu.descriptionField")}</Label>
              <Textarea id="menu-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={500} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="menu-category">{t("menu.category")}</Label>
                <Input id="menu-category" value={category} onChange={(event) => setCategory(event.target.value)} placeholder={t("menu.categoryPlaceholder")} maxLength={60} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="menu-price">{t("menu.price")} ({staff.restaurant.currency})</Label>
                <Input id="menu-price" type="number" inputMode="numeric" min="0" step="1" value={price} onChange={(event) => setPrice(event.target.value)} required />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={saveItem.isPending}>
                {saveItem.isPending ? t("common.saving") : t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
