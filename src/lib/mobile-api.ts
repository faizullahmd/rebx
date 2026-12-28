import "server-only";

import { NextResponse } from "next/server";
import { resolveDealParticipant, type DealActor, type DealParticipant } from "@/lib/data/deal-operations";

export function mobileError(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * Loads the deal and the caller's part in it, using the same rules as the web app.
 * Returns an error response instead of throwing for "missing" and "not yours".
 */
export async function loadMobileDealParticipant(
  user: DealActor,
  dealId: number
): Promise<{ participant: DealParticipant; errorResponse?: never } | { participant?: never; errorResponse: NextResponse }> {
  if (!Number.isInteger(dealId) || dealId <= 0) {
    return { errorResponse: mobileError("Invalid deal ID.", 400) };
  }
  try {
    return { participant: await resolveDealParticipant(user, dealId) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "Deal not found.") return { errorResponse: mobileError(message, 404) };
    if (message.startsWith("You are not authorized")) return { errorResponse: mobileError("Forbidden", 403) };
    throw error;
  }
}
