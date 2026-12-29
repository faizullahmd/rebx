import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { formatListingPrice } from "@/lib/price";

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
      select: {
        id: true,
        agentId: true,
        customerId: true,
        contactEmail: true,
        listing: { select: { agentId: true, currency: true } },
      },
    });
    if (!deal) {
      return NextResponse.json({ success: false, error: "Deal not found." }, { status: 404 });
    }

    let participantRole: "ADMIN" | "AGENT" | "CUSTOMER";
    if (user.role === "ADMIN") {
      participantRole = "ADMIN";
    } else if (deal.agentId === user.id || deal.listing.agentId === user.id) {
      participantRole = "AGENT";
    } else if (
      deal.customerId === user.id ||
      (user.email && deal.contactEmail?.toLowerCase() === user.email.toLowerCase())
    ) {
      participantRole = "CUSTOMER";
    } else {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const offerMsg = await prisma.dealMessage.findFirst({
      where: { id: messageId, dealId, type: "OFFER" },
    });
    if (!offerMsg) {
      return NextResponse.json({ success: false, error: "Offer not found." }, { status: 404 });
    }

    // Only the OTHER party can accept or reject an offer, never the sender
    if (offerMsg.senderId === user.id || offerMsg.senderRole === participantRole) {
      const action = decision === "ACCEPTED" ? "accept" : "reject";
      return NextResponse.json(
        { success: false, error: `You cannot ${action} your own offer.` },
        { status: 403 }
      );
    }

    if (offerMsg.offerStatus !== "PENDING") {
      return NextResponse.json(
        { success: false, error: `Offer is already ${offerMsg.offerStatus}.` },
        { status: 409 }
      );
    }

    const formattedAmount = formatListingPrice(offerMsg.amount, deal.listing.currency);

    // Block expired offers and record expiration (matching web acceptDealOffer)
    if (offerMsg.expiresAt && offerMsg.expiresAt < new Date()) {
      await prisma.$transaction(async (tx) => {
        const res = await tx.dealMessage.updateMany({
          where: { id: offerMsg.id, offerStatus: "PENDING" },
          data: { offerStatus: "EXPIRED" },
        });
        if (res.count === 1) {
          await tx.dealMessage.create({
            data: {
              dealId,
              senderRole: "SYSTEM",
              type: "EVENT",
              text: `Offer of ${formattedAmount} expired`,
            },
          });
        }
      });

      return NextResponse.json(
        {
          success: false,
          error: "This offer has expired.",
          data: { messageId: offerMsg.id, offerStatus: "EXPIRED" },
        },
        { status: 409 }
      );
    }

    const nextStage = decision === "ACCEPTED" ? "UNDER_CONTRACT" : "NEGOTIATION";

    const applied = await prisma.$transaction(async (tx) => {
      const res = await tx.dealMessage.updateMany({
        where: { id: offerMsg.id, offerStatus: "PENDING" },
        data: { offerStatus: decision },
      });
      if (res.count !== 1) {
        return false;
      }

      await tx.dealMessage.create({
        data: {
          dealId,
          senderRole: "SYSTEM",
          type: "EVENT",
          text:
            decision === "ACCEPTED"
              ? `Offer accepted: ${formattedAmount}. Stage changed to Under contract`
              : `Offer of ${formattedAmount} rejected`,
        },
      });

      await tx.deal.update({
        where: { id: dealId },
        data:
          decision === "ACCEPTED"
            ? {
                stage: "UNDER_CONTRACT",
                offerAmount: offerMsg.amount,
                updatedAt: new Date(),
              }
            : {
                stage: "NEGOTIATION",
                updatedAt: new Date(),
              },
      });

      return true;
    });

    if (!applied) {
      return NextResponse.json(
        { success: false, error: "Offer is no longer pending." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        messageId: offerMsg.id,
        offerStatus: decision,
        nextStage,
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
