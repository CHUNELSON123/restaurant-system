import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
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
import { useI18n, type MessageKey } from "@/lib/i18n";
import { canAccess } from "@/lib/navigation";
import { staffListQuery } from "@/lib/staff-list";
import { createStaffMember } from "@/lib/staff.functions";
import { newStaffSchema, type CreateStaffResult, type NewStaffInput } from "@/lib/staff.schema";

export const Route = createFileRoute("/_authenticated/staff")({
  head: () => ({
    meta: [
      { title: "Staff · Restaurant Sales & Orders" },
      { name: "description", content: "Employees of your restaurant." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Staff · Restaurant Sales & Orders" },
      { property: "og:description", content: "Employees of your restaurant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: ({ context }) => {
    if (!canAccess(context.staff.role, "/staff")) throw redirect({ to: "/dashboard" });
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(staffListQuery),
  errorComponent: StaffError,
  notFoundComponent: () => null,
  component: StaffPage,
});

function StaffError({ reset }: ErrorComponentProps) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div className="rounded-lg border border-border bg-card p-6">
      <p className="text-sm text-muted-foreground">{t("common.error")}</p>
      <Button
        className="mt-4"
        onClick={() => {
          void router.invalidate();
          reset();
        }}
      >
        {t("common.retry")}
      </Button>
    </div>
  );
}

const ERROR_KEYS: Record<Extract<CreateStaffResult, { ok: false }>["error"], MessageKey> = {
  not_signed_in: "common.error",
  forbidden: "staff.forbidden",
  email_exists: "staff.emailExists",
  failed: "common.error",
};

function AddStaffDialog() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const createStaff = useServerFn(createStaffMember);
  const [open, setOpen] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<NewStaffInput["role"]>("waiter");

  const mutation = useMutation({
    mutationFn: async (input: NewStaffInput) => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken) return { ok: false, error: "not_signed_in" } satisfies CreateStaffResult;
      return createStaff({ data: { ...input, accessToken } });
    },
    onSuccess: async (result) => {
      if (!result.ok) {
        toast.error(t(ERROR_KEYS[result.error]));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: staffListQuery.queryKey });
      toast.success(t("staff.created"));
      setOpen(false);
      setFullName("");
      setEmail("");
      setPassword("");
      setRole("waiter");
    },
    onError: () => toast.error(t("common.error")),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = newStaffSchema.safeParse({ fullName, email, password, role });
    if (!parsed.success) {
      toast.error(t("staff.invalid"));
      return;
    }
    mutation.mutate(parsed.data);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus />
          {t("staff.add")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">{t("staff.addTitle")}</DialogTitle>
          <DialogDescription>{t("staff.addDesc")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="staff-name">{t("staff.fullName")}</Label>
            <Input id="staff-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="staff-email">{t("auth.email")}</Label>
            <Input
              id="staff-email"
              type="email"
              autoComplete="off"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="staff-role">{t("staff.role")}</Label>
            <Select value={role} onValueChange={(v) => setRole(v === "kitchen_staff" ? "kitchen_staff" : "waiter")}>
              <SelectTrigger id="staff-role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="waiter">{t("role.waiter")}</SelectItem>
                <SelectItem value="kitchen_staff">{t("role.kitchen_staff")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="staff-password">{t("staff.initialPassword")}</Label>
            <Input
              id="staff-password"
              type="text"
              autoComplete="off"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("staff.passwordHint")}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t("staff.creating") : t("staff.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StaffPage() {
  const me = useStaff();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data: members } = useSuspenseQuery(staffListQuery);

  const setActive = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const { error } = await supabase.from("profiles").update({ is_active: isActive }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: staffListQuery.queryKey });
      toast.success(t("staff.updated"));
    },
    onError: () => toast.error(t("common.error")),
  });

  return (
    <>
      <PageHeader title={t("nav.staff")} description={t("desc.staff")} action={<AddStaffDialog />} />
      <div className="grid gap-3 sm:hidden">
        {members.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("staff.empty")}</div>
        ) : members.map((member) => (
          <article key={member.id} className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {member.fullName}{member.id === me.userId ? <span className="ml-2 text-xs font-normal text-muted-foreground">({t("staff.you")})</span> : null}
              </p>
              <div className="mt-2">
                {member.role ? <Badge variant={member.role === "owner" ? "default" : "secondary"}>{t(`role.${member.role}`)}</Badge> : "—"}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-xs text-muted-foreground">{member.isActive ? t("staff.active") : t("staff.inactive")}</span>
              <Switch
                aria-label={`${t("staff.active")}: ${member.fullName}`}
                checked={member.isActive}
                disabled={member.id === me.userId || setActive.isPending}
                onCheckedChange={(checked) => setActive.mutate({ id: member.id, isActive: checked })}
              />
            </div>
          </article>
        ))}
      </div>
      <div className="hidden overflow-hidden rounded-lg border border-border bg-card sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("staff.name")}</TableHead>
              <TableHead>{t("staff.role")}</TableHead>
              <TableHead className="text-right">{t("staff.active")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3} className="py-8 text-center text-muted-foreground">
                  {t("staff.empty")}
                </TableCell>
              </TableRow>
            ) : (
              members.map((member) => (
                <TableRow key={member.id}>
                  <TableCell className="font-medium">
                    {member.fullName}
                    {member.id === me.userId ? (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        ({t("staff.you")})
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {member.role ? (
                      <Badge variant={member.role === "owner" ? "default" : "secondary"}>
                        {t(`role.${member.role}`)}
                      </Badge>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Switch
                      aria-label={`${t("staff.active")}: ${member.fullName}`}
                      checked={member.isActive}
                      disabled={member.id === me.userId || setActive.isPending}
                      onCheckedChange={(checked) => setActive.mutate({ id: member.id, isActive: checked })}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
