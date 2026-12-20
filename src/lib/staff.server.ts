import { createClient } from "@supabase/supabase-js";
import type { z } from "zod";

import type { Database } from "@/integrations/supabase/types";
import type { CreateStaffResult, createStaffRequestSchema } from "@/lib/staff.schema";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing server setting ${name}`);
  return value;
}

// Opaque sb_ keys are not JWTs: send them as apikey only, never as a bearer token.
function keyFetch(key: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
}

const noSession = { persistSession: false, autoRefreshToken: false } as const;

export async function createStaffAccount(
  input: z.infer<typeof createStaffRequestSchema>,
): Promise<CreateStaffResult> {
  const url = requireEnv("SUPABASE_URL");
  const publishableKey = requireEnv("SUPABASE_PUBLISHABLE_KEY");

  // 1. Identify the caller with their own token; row-level security applies to these reads.
  const asCaller = createClient<Database>(url, publishableKey, {
    auth: noSession,
    global: {
      headers: { Authorization: `Bearer ${input.accessToken}` },
      fetch: keyFetch(publishableKey),
    },
  });
  const { data: userData, error: userError } = await asCaller.auth.getUser(input.accessToken);
  if (userError || !userData.user) return { ok: false, error: "not_signed_in" };

  const [restaurantRes, ownerRes] = await Promise.all([
    asCaller.rpc("current_restaurant_id"),
    asCaller.rpc("has_role", { _user_id: userData.user.id, _role: "owner" }),
  ]);
  const restaurantId = restaurantRes.data;
  if (!restaurantId || ownerRes.data !== true) return { ok: false, error: "forbidden" };

  // 2. Only now use the privileged client, and only for this restaurant.
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const admin = createClient<Database>(url, serviceKey, {
    auth: noSession,
    global: { fetch: keyFetch(serviceKey) },
  });

  const created = await admin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
  });
  if (created.error || !created.data.user) {
    const code = created.error?.code;
    if (code === "email_exists" || code === "user_already_exists") {
      return { ok: false, error: "email_exists" };
    }
    console.error("createStaffAccount: createUser failed", created.error?.message);
    return { ok: false, error: "failed" };
  }
  const newUserId = created.data.user.id;

  const profileRes = await admin
    .from("profiles")
    .insert({ id: newUserId, restaurant_id: restaurantId, full_name: input.fullName });
  const roleRes = profileRes.error
    ? null
    : await admin.from("user_roles").insert({ user_id: newUserId, role: input.role });

  if (profileRes.error || roleRes?.error) {
    console.error(
      "createStaffAccount: profile or role insert failed",
      profileRes.error?.message ?? roleRes?.error?.message,
    );
    // Removing the account also removes its profile, so no half-created employee remains.
    await admin.auth.admin.deleteUser(newUserId);
    return { ok: false, error: "failed" };
  }

  return { ok: true };
}
