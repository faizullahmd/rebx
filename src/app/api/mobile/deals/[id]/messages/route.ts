import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function POST(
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
    const isOffer = body?.type === "OFFER";
    const rawAmount =
      body?.amount !== undefined && body?.amount !== "" ? Number(body.amount) : null;
    const text = typeof body?.text === "string" ? body.text.trim() : "";

    if (isOffer) {
      if (rawAmount === null || !Number.isFinite(rawAmount) || rawAmount <= 0) {
        return NextResponse.json(
          { success: false, error: "Please enter a valid offer amount." },
          { status: 400 }
        );
      }
    } else if (!text) {
      return NextResponse.json(
        { success: false, error: "Message text is required." },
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

    const canSend =
      user.role === "ADMIN" ||
      deal.agentId === user.id ||
      deal.customerId === user.id;

    if (!canSend) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const senderRole =
      user.role === "ADMIN" || deal.agentId === user.id ? "AGENT" : "CUSTOMER";

    const created = await prisma.$transaction(async (tx) => {
      const msg = await tx.dealMessage.create({
        data: {
          dealId: deal.id,
          senderRole,
          senderId: user.id,
          type: isOffer ? "OFFER" : "MESSAGE",
          text: isOffer
            ? text || `Formal offer of ₹${rawAmount!.toLocaleString("en-IN")}`
            : text,
          amount: isOffer ? rawAmount : null,
          offerStatus: isOffer ? "PENDING" : null,
        },
        include: {
          sender: { select: { name: true } },
        },
      });

      if (isOffer && rawAmount !== null) {
        await tx.deal.update({
          where: { id: deal.id },
          data: { offerAmount: rawAmount, stage: "OFFER_MADE" },
        });
      }

      return msg;
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: created.id,
          senderRole: created.senderRole,
          senderId: created.senderId,
          senderName: created.sender?.name ?? senderRole,
          type: created.type,
          text: created.text,
          amount: created.amount !== null ? Number(created.amount) : null,
          offerStatus: created.offerStatus ?? null,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/mobile/deals/[id]/messages error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to send message." },
      { status: 500 }
    );
  }
}
