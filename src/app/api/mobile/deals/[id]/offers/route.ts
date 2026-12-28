import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const dealId = Number(id);
    if (!Number.isInteger(dealId) || dealId <= 0) {
      return NextResponse.json({ success: false, error: "Invalid deal ID." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const messageId = Number(body?.messageId);
    const decision =
      body?.decision === "ACCEPTED" || body?.decision === "REJECTED"
        ? body.decision
        : null;

    if (!Number.isInteger(messageId) || messageId <= 0 || !decision) {
      return NextResponse.json(
        { success: false, error: "messageId and decision (ACCEPTED or REJECTED) are required." },
        { status: 400 }
      );
    }

    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: { id: true, agentId: true, customerId: true },
    });
    if (!deal) {
      return NextResponse.json({ success: false, error: "Deal not found." }, { status: 404 });
    }

    const canAct =
      user.role === "ADMIN" ||
      deal.agentId === user.id ||
      deal.customerId === user.id;
    if (!canAct) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const offerMsg = await prisma.dealMessage.findFirst({
      where: { id: messageId, dealId, type: "OFFER" },
    });
    if (!offerMsg) {
      return NextResponse.json({ success: false, error: "Offer not found." }, { status: 404 });
    }
    if (offerMsg.offerStatus !== "PENDING") {
      return NextResponse.json(
        { success: false, error: `Offer is already ${offerMsg.offerStatus}.` },
        { status: 409 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const m = await tx.dealMessage.update({
        where: { id: offerMsg.id },
        data: { offerStatus: decision },
      });

      await tx.deal.update({
        where: { id: dealId },
        data: {
          stage: decision === "ACCEPTED" ? "UNDER_CONTRACT" : "NEGOTIATION",
        },
      });

      return m;
    });

    return NextResponse.json({
      success: true,
      data: {
        messageId: updated.id,
        offerStatus: updated.offerStatus,
        nextStage: decision === "ACCEPTED" ? "UNDER_CONTRACT" : "NEGOTIATION",
      },
    });
  } catch (error) {
    console.error("PATCH /api/mobile/deals/[id]/offers error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to respond to offer." },
      { status: 500 }
    );
  }
}
