import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { AppRole } from "@/lib/auth";

export interface StaffMember {
  id: string;
  fullName: string;
  isActive: boolean;
  role: AppRole | null;
}

// Row-level security limits both reads to the owner's own restaurant.
async function fetchStaffList(): Promise<StaffMember[]> {
  const [profiles, roles] = await Promise.all([
    supabase.from("profiles").select("id, full_name, is_active").order("full_name"),
    supabase.from("user_roles").select("user_id, role"),
  ]);
  if (profiles.error) throw profiles.error;
  if (roles.error) throw roles.error;
  const roleByUser = new Map(roles.data.map((r) => [r.user_id, r.role]));
  return profiles.data.map((p) => ({
    id: p.id,
    fullName: p.full_name,
    isActive: p.is_active,
    role: roleByUser.get(p.id) ?? null,
  }));
}

export const staffListQuery = queryOptions({
  queryKey: ["staff-list"] as const,
  queryFn: fetchStaffList,
});
