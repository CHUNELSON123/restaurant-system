import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { Armchair, Pencil, Plus, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useI18n } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";

type DiningTable = Database["public"]["Tables"]["dining_tables"]["Row"];

interface TableFormValues {
  id?: string;
  label: string;
  capacity: number | null;
}

export const Route = createFileRoute("/_authenticated/tables")({
  head: () => ({
    meta: [
      { title: "Tables · Restaurant Sales & Orders" },
      { name: "description", content: "Manage your restaurant dining tables." },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/tables")) throw redirect({ to: "/dashboard" });
  },
  component: TablesPage,
});

function TablesPage() {
  const staff = useStaff();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const queryKey = ["dining-tables", staff.restaurant.id] as const;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<DiningTable | null>(null);
  const [label, setLabel] = useState("");
  const [capacity, setCapacity] = useState("");

  const {
    data: tables = [],
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("dining_tables")
        .select("*")
        .eq("restaurant_id", staff.restaurant.id)
        .order("label", { ascending: true });
      if (error) throw error;
      return data;
    },
  });

  const saveTable = useMutation({
    mutationFn: async (values: TableFormValues) => {
      const payload = { label: values.label.trim(), capacity: values.capacity };
      const result = values.id
        ? await supabase
            .from("dining_tables")
            .update(payload)
            .eq("id", values.id)
            .eq("restaurant_id", staff.restaurant.id)
        : await supabase.from("dining_tables").insert({
            ...payload,
            restaurant_id: staff.restaurant.id,
          });
      if (result.error) throw result.error;
    },
    onSuccess: async (_, values) => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success(values.id ? t("tables.updated") : t("tables.created"));
      closeDialog();
    },
    onError: (error) => {
      const databaseError = error as { code?: string };
      toast.error(databaseError.code === "23505" ? t("tables.duplicateLabel") : t("common.error"));
    },
  });

  const setActive = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase
        .from("dining_tables")
        .update({ is_active: active })
        .eq("id", id)
        .eq("restaurant_id", staff.restaurant.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success(t("tables.updated"));
    },
    onError: () => toast.error(t("common.error")),
  });

  function resetForm() {
    setEditingTable(null);
    setLabel("");
    setCapacity("");
  }

  function closeDialog() {
    setDialogOpen(false);
    resetForm();
  }

  function openCreateDialog() {
    resetForm();
    setDialogOpen(true);
  }

  function openEditDialog(table: DiningTable) {
    setEditingTable(table);
    setLabel(table.label);
    setCapacity(table.capacity === null ? "" : String(table.capacity));
    setDialogOpen(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedCapacity = capacity.trim() === "" ? null : Number(capacity);
    if (parsedCapacity !== null && (!Number.isSafeInteger(parsedCapacity) || parsedCapacity < 1)) {
      toast.error(t("tables.invalidCapacity"));
      return;
    }
    if (!label.trim()) {
      toast.error(t("tables.labelRequired"));
      return;
    }
    saveTable.mutate({
      ...(editingTable ? { id: editingTable.id } : {}),
      label,
      capacity: parsedCapacity,
    });
  }

  const activeCount = tables.filter((table) => table.is_active).length;

  return (
    <>
      <PageHeader
        title={t("tables.title")}
        description={t("tables.description")}
        action={<Button onClick={openCreateDialog}><Plus />{t("tables.add")}</Button>}
      />

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("tables.total")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{tables.length}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("tables.active")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{activeCount}</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("tables.inactive")}</CardTitle></CardHeader>
          <CardContent><p className="font-display text-2xl font-semibold">{tables.length - activeCount}</p></CardContent>
        </Card>
      </div>

      {isPending ? (
        <div className="rounded-lg border border-border bg-card p-10 text-center text-sm text-muted-foreground">{t("common.loading")}</div>
      ) : isError ? (
        <div className="rounded-lg border border-border bg-card p-10 text-center">
          <p className="mb-3 text-sm text-muted-foreground">{t("common.error")}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>{t("common.retry")}</Button>
        </div>
      ) : tables.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-6 py-14 text-center">
          <Armchair className="mx-auto mb-3 size-9 text-muted-foreground" />
          <h2 className="font-display text-lg font-semibold">{t("tables.empty")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("tables.emptyHint")}</p>
          <Button className="mt-5" onClick={openCreateDialog}><Plus />{t("tables.addFirst")}</Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((table) => (
            <Card key={table.id} className={!table.is_active ? "opacity-70" : undefined}>
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div className="flex items-center gap-3">
                  <div className="rounded-lg bg-primary/10 p-2 text-primary"><Armchair className="size-5" /></div>
                  <div>
                    <CardTitle className="font-display text-lg">{table.label}</CardTitle>
                    <CardDescription className="mt-1">
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3" />
                        {table.capacity ? table.capacity + " " + t("tables.seats") : t("tables.capacityNotSet")}
                      </span>
                    </CardDescription>
                  </div>
                </div>
                <Badge variant={table.is_active ? "default" : "secondary"}>{table.is_active ? t("tables.active") : t("tables.inactive")}</Badge>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <div className="flex min-w-0 items-center gap-2">
                  <Switch
                    checked={table.is_active}
                    disabled={setActive.isPending}
                    onCheckedChange={(active) => setActive.mutate({ id: table.id, active })}
                    aria-label={t("tables.active") + ": " + table.label}
                  />
                  <span className="text-xs text-muted-foreground">{t("tables.availableForOrders")}</span>
                </div>
                <Button variant="outline" size="sm" onClick={() => openEditDialog(table)}><Pencil />{t("tables.edit")}</Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => open ? setDialogOpen(true) : closeDialog()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingTable ? t("tables.editTitle") : t("tables.addTitle")}</DialogTitle>
            <DialogDescription>{t("tables.formDescription")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="table-label">{t("tables.label")}</Label>
              <Input id="table-label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder={t("tables.labelPlaceholder")} required maxLength={40} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="table-capacity">{t("tables.capacity")}</Label>
              <Input id="table-capacity" type="number" inputMode="numeric" min="1" step="1" value={capacity} onChange={(event) => setCapacity(event.target.value)} placeholder={t("tables.capacityPlaceholder")} />
              <p className="text-xs text-muted-foreground">{t("tables.capacityHint")}</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={saveTable.isPending}>{saveTable.isPending ? t("common.saving") : t("common.save")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
