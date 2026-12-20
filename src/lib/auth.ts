import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { Language } from "@/lib/i18n";

export type AppRole = Database["public"]["Enums"]["app_role"];

export interface StaffSession {
  userId: string;
  email: string;
  fullName: string;
  role: AppRole;
  language: Language;
  restaurant: { id: string; name: string; currency: string };
}

export type SessionState =
  | { status: "signed_out" }
  | { status: "no_access" }
  | { status: "ok"; staff: StaffSession };

/** Who is signed in and what they may reach. Row-level security decides what these reads return. */
export async function fetchSessionState(): Promise<SessionState> {
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return { status: "signed_out" };

  const [profileRes, roleRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, is_active, language, restaurant_id")
      .eq("id", user.id)
      .maybeSingle(),
    supabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
  ]);
  if (profileRes.error) throw profileRes.error;
  if (roleRes.error) throw roleRes.error;

  const profile = profileRes.data;
  const role = roleRes.data?.role;
  if (!profile || !profile.is_active || !role) return { status: "no_access" };

  const restaurantRes = await supabase
    .from("restaurants")
    .select("id, name, currency")
    .eq("id", profile.restaurant_id)
    .maybeSingle();
  if (restaurantRes.error) throw restaurantRes.error;
  if (!restaurantRes.data) return { status: "no_access" };

  return {
    status: "ok",
    staff: {
      userId: user.id,
      email: user.email ?? "",
      fullName: profile.full_name,
      role,
      language: profile.language === "fr" ? "fr" : "en",
      restaurant: restaurantRes.data,
    },
  };
}

export const sessionQuery = queryOptions({
  queryKey: ["staff-session"] as const,
  queryFn: fetchSessionState,
  staleTime: 5 * 60_000,
});
