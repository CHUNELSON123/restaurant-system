import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import {
  ChefHat,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LogOut,
  Armchair,
  UtensilsCrossed,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useEffect } from "react";

import { LanguageToggle } from "@/components/language-toggle";
import { StaffNotifications } from "@/components/staff-notifications";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { sessionQuery, type SessionState } from "@/lib/auth";
import { useI18n, type Language } from "@/lib/i18n";
import { navItemsForRole, type AppPath } from "@/lib/navigation";

const ICONS: Record<AppPath, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/orders": ClipboardList,
  "/kitchen": ChefHat,
  "/payments": Wallet,
  "/reports": FileText,
  "/tables": Armchair,
  "/menu": UtensilsCrossed,
  "/staff": Users,
};

function NavList() {
  const staff = useStaff();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();

  return (
    <SidebarMenu>
      {navItemsForRole(staff.role).map((item) => {
        const Icon = ICONS[item.to];
        return (
          <SidebarMenuItem key={item.to}>
            <SidebarMenuButton asChild isActive={pathname === item.to} className="h-10 rounded-lg px-3 text-sm">
              <Link to={item.to} onClick={() => setOpenMobile(false)}>
                <Icon />
                <span>{t(item.labelKey)}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

export function AppShell() {
  const staff = useStaff();
  const { t, setLang } = useI18n();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // The employee's saved language wins over the device's remembered one.
  useEffect(() => {
    setLang(staff.language);
  }, [staff.language, staff.userId, setLang]);

  async function saveLanguage(lang: Language) {
    queryClient.setQueryData<SessionState>(sessionQuery.queryKey, (prev) =>
      prev?.status === "ok" ? { status: "ok", staff: { ...prev.staff, language: lang } } : prev,
    );
    await supabase.rpc("set_my_language", { _language: lang });
  }

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
  }

  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader className="gap-1 px-4 py-4">
          <p className="truncate font-display text-base font-semibold leading-tight text-sidebar-accent-foreground">
            {staff.restaurant.name}
          </p>
          <p className="truncate text-xs text-sidebar-foreground/70">{t("app.name")}</p>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <NavList />
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="gap-3 border-t border-sidebar-border p-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-sidebar-accent-foreground">
              {staff.fullName}
            </p>
            <p className="truncate text-xs text-sidebar-primary">{t(`role.${staff.role}`)}</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void signOut()}
            className="justify-start border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <LogOut />
            {t("auth.signOut")}
          </Button>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="sticky top-0 z-10 grid h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-border/80 bg-background/95 px-4 backdrop-blur">
          <SidebarTrigger />
          <p className="truncate text-sm font-medium text-foreground">{staff.restaurant.name}</p>
          <div className="flex items-center gap-1">
            <StaffNotifications />
            <LanguageToggle onChange={(lang) => void saveLanguage(lang)} />
          </div>
        </header>
        <main className="mx-auto flex min-w-0 w-full max-w-7xl flex-1 flex-col px-3 py-4 sm:px-5 sm:py-6 lg:px-7 lg:py-7 [&>*]:w-full [&>*]:min-w-0">
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
