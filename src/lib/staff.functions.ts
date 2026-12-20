import { createServerFn } from "@tanstack/react-start";

import { createStaffRequestSchema } from "@/lib/staff.schema";
import { createStaffAccount } from "@/lib/staff.server";

export const createStaffMember = createServerFn({ method: "POST" })
  .inputValidator((data) => createStaffRequestSchema.parse(data))
  .handler(async ({ data }) => createStaffAccount(data));
