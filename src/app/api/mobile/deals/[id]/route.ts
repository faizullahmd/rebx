import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

import { applyDealUpdate } from "@/lib/data/deal-operations";

export const dynamic = "force-dynamic";

const VALID_STAGES = new Set<string>([
  "NEW",
  "CONTACTED",
  "VIEWING_SCHEDULED",
  "OFFER_MADE",
  "NEGOTIATION",
  "UNDER_CONTRACT",
  "CLOSED_WON",
  "CLOSED_LOST",
]);

export async function GET(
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

    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            city: true,
            developerId: true,
            images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true } },
          },
        },
        agent: { select: { id: true, name: true, email: true } },
        customer: { select: { id: true, name: true, email: true } },
        siteVisits: {
          where: { status: { in: ["PENDING", "CONFIRMED"] } },
          orderBy: { date: "asc" },
          take: 1,
          select: {
            id: true,
            date: true,
            timeSlot: true,
            status: true,
            visitType: true,
          },
        },
        messages: {
          orderBy: { createdAt: "asc" },
          include: {
            sender: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!deal) {
      return NextResponse.json({ success: false, error: "Deal not found." }, { status: 404 });
    }

    const canAccess =
      user.role === "ADMIN" ||
      deal.agentId === user.id ||
      deal.customerId === user.id ||
      deal.listing.developerId === user.id;

    if (!canAccess) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json({
      success: true,
      data: {
        id: deal.id,
        stage: deal.stage,
        contactName: deal.contactName,
        contactEmail: deal.contactEmail,
        contactPhone: deal.contactPhone,
        message: deal.message,
        offerAmount: deal.offerAmount !== null ? Number(deal.offerAmount) : null,
        createdAt: deal.createdAt.toISOString(),
        updatedAt: deal.updatedAt.toISOString(),
        listing: {
          id: deal.listing.id,
          title: deal.listing.title,
          city: deal.listing.city,
          imageUrl: deal.listing.images[0]?.url ?? null,
        },
        agent: deal.agent,
        customer: deal.customer,
        nextVisit: deal.siteVisits[0]
          ? {
              id: deal.siteVisits[0].id,
              date: deal.siteVisits[0].date.toISOString().slice(0, 10),
              timeSlot: deal.siteVisits[0].timeSlot,
              status: deal.siteVisits[0].status,
              visitType: deal.siteVisits[0].visitType,
            }
          : null,
        messages: deal.messages.map((m) => ({
          id: m.id,
          senderRole: m.senderRole,
          senderId: m.senderId,
          senderName: m.sender?.name ?? m.senderRole,
          type: m.type,
          text: m.text,
          amount: m.amount !== null ? Number(m.amount) : null,
          offerStatus: m.offerStatus ?? null,
          createdAt: m.createdAt.toISOString(),
        })),
      },
    });
  } catch (error) {
    console.error("GET /api/mobile/deals/[id] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load deal details." },
      { status: 500 }
    );
  }
}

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
    const nextStage = typeof body?.stage === "string" ? body.stage.trim() : "";
    if (!VALID_STAGES.has(nextStage)) {
      return NextResponse.json(
        { success: false, error: "Invalid deal stage." },
        { status: 400 }
      );
    }

    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: { id: true, offerAmount: true, notes: true },
    });
    if (!deal) {
      return NextResponse.json({ success: false, error: "Deal not found." }, { status: 404 });
    }

    // Same rules and side effects as the web form (listing status, booking, emails).
    // The amount and notes are passed back unchanged so a stage tap cannot wipe them.
    const result = await applyDealUpdate(
      user,
      dealId,
      {
        stage: nextStage,
        offerAmount: deal.offerAmount !== null ? deal.offerAmount.toString() : "",
        notes: deal.notes ?? "",
      },
      req.headers.get("host")
    );
    if (result?.message !== "Deal updated.") {
      const message = result?.message || "Failed to update deal stage.";
      return NextResponse.json(
        { success: false, error: message },
        { status: message.startsWith("You are not allowed") ? 403 : 400 }
      );
    }

    const eventMsg = await prisma.dealMessage.create({
      data: {
        dealId: deal.id,
        senderRole: "AGENT",
        senderId: user.id,
        type: "EVENT",
        text: `Deal stage updated to ${nextStage.replace(/_/g, " ")}.`,
      },
      include: { sender: { select: { name: true } } },
    });
    const updated = { deal: { stage: nextStage }, eventMsg };

    return NextResponse.json({
      success: true,
      data: {
        stage: updated.deal.stage,
        eventMessage: {
          id: updated.eventMsg.id,
          senderRole: updated.eventMsg.senderRole,
          senderId: updated.eventMsg.senderId,
          senderName: updated.eventMsg.sender?.name ?? user.name,
          type: updated.eventMsg.type,
          text: updated.eventMsg.text,
          amount: null,
          offerStatus: null,
          createdAt: updated.eventMsg.createdAt.toISOString(),
        },
      },
    });
  } catch (error) {
    console.error("PATCH /api/mobile/deals/[id] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update deal stage." },
      { status: 500 }
    );
  }
}
