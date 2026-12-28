import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { loadMobileDealParticipant, mobileError } from "@/lib/mobile-api";
import { acceptOffer, rejectOffer } from "@/lib/data/deal-operations";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) return mobileError("Unauthorized", 401);

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    const messageId = Number(body?.messageId);
    const decision =
      body?.decision === "ACCEPTED" || body?.decision === "REJECTED" ? body.decision : null;
    if (!Number.isInteger(messageId) || messageId <= 0 || !decision) {
      return mobileError("messageId and decision (ACCEPTED or REJECTED) are required.", 400);
    }

    const { participant, errorResponse } = await loadMobileDealParticipant(user, Number(id));
    if (errorResponse) return errorResponse;

    const host = req.headers.get("host");
    const result =
      decision === "ACCEPTED"
        ? await acceptOffer(participant, messageId, host)
        : await rejectOffer(participant, messageId, undefined, host);
    if (!result.success) {
      const message = ("message" in result && result.message) || "Failed to respond to offer.";
      return mobileError(message, message === "Offer not found." ? 404 : 409);
    }

    const deal = await prisma.deal.findUniqueOrThrow({
      where: { id: participant.deal.id },
      select: { stage: true },
    });
    return NextResponse.json({
      success: true,
      data: { messageId, offerStatus: decision, nextStage: deal.stage },
    });
  } catch (error) {
    console.error("PATCH /api/mobile/deals/[id]/offers error:", error);
    return mobileError("Failed to respond to offer.", 500);
  }
}
