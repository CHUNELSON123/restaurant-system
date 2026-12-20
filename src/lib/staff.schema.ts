import { z } from "zod";

export const newStaffSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72),
  // Owners add waiters and kitchen staff; further owners are not created from the app.
  role: z.enum(["waiter", "kitchen_staff"]),
});

export type NewStaffInput = z.infer<typeof newStaffSchema>;

export const createStaffRequestSchema = newStaffSchema.extend({
  accessToken: z.string().min(20),
});

export type CreateStaffResult =
  | { ok: true }
  | { ok: false; error: "not_signed_in" | "forbidden" | "email_exists" | "failed" };
