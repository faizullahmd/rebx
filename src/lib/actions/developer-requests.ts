"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import { RejectDeveloperRequestSchema } from "@/lib/validation/developer-request";
import {
  approvePendingDeveloperRequest,
  rejectDeveloperRequestById,
} from "@/lib/data/developer-requests";

export async function approveDeveloperRequest(requestId: number) {
  await requireRole("ADMIN");
  await approvePendingDeveloperRequest(requestId, (await headers()).get("host"));
}

export async function rejectDeveloperRequest(requestId: number, formData: FormData) {
  await requireRole("ADMIN");

  const validatedFields = RejectDeveloperRequestSchema.safeParse(Object.fromEntries(formData));
  if (!validatedFields.success) {
    return;
  }

  await rejectDeveloperRequestById(requestId, validatedFields.data.rejectionReason || null);
}
