import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const where =
      user.role === "ADMIN"
        ? {}
        : user.role === "AGENT"
          ? { agentId: user.id }
          : user.role === "DEVELOPER"
            ? { listing: { developerId: user.id } }
            : { customerId: user.id };

    const deals = await prisma.deal.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      take: 50,
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            city: true,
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
        _count: { select: { messages: true } },
      },
    });

    return NextResponse.json({
      success: true,
      data: deals.map((d) => ({
        id: d.id,
        stage: d.stage,
        contactName: d.contactName,
        contactEmail: d.contactEmail,
        contactPhone: d.contactPhone,
        message: d.message,
        offerAmount: d.offerAmount !== null ? Number(d.offerAmount) : null,
        messageCount: d._count.messages,
        updatedAt: d.updatedAt.toISOString(),
        listing: {
          id: d.listing.id,
          title: d.listing.title,
          city: d.listing.city,
          imageUrl: d.listing.images[0]?.url ?? null,
        },
        agent: d.agent,
        customer: d.customer,
        nextVisit: d.siteVisits[0]
          ? {
              id: d.siteVisits[0].id,
              date: d.siteVisits[0].date.toISOString().slice(0, 10),
              timeSlot: d.siteVisits[0].timeSlot,
              status: d.siteVisits[0].status,
              visitType: d.siteVisits[0].visitType,
            }
          : null,
      })),
    });
  } catch (error) {
    console.error("GET /api/mobile/deals error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load deals." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const listingId = Number(body?.listingId);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    const contactPhone =
      typeof body?.contactPhone === "string" ? body.contactPhone.trim() : null;

    if (!Number.isInteger(listingId) || listingId <= 0) {
      return NextResponse.json(
        { success: false, error: "Valid listingId is required." },
        { status: 400 }
      );
    }

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, agentId: true, title: true, status: true },
    });

    if (!listing || listing.status !== "ACTIVE") {
      return NextResponse.json(
        { success: false, error: "Active listing not found." },
        { status: 404 }
      );
    }

    const existingDeal = await prisma.deal.findFirst({
      where: {
        listingId: listing.id,
        customerId: user.id,
      },
      orderBy: { createdAt: "desc" },
    });

    if (existingDeal) {
      if (message) {
        await prisma.dealMessage.create({
          data: {
            dealId: existingDeal.id,
            senderRole: user.role === "AGENT" ? "AGENT" : "CUSTOMER",
            senderId: user.id,
            type: "MESSAGE",
            text: message,
          },
        });
      }
      return NextResponse.json({
        success: true,
        data: { id: existingDeal.id, existing: true },
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      const deal = await tx.deal.create({
        data: {
          listingId: listing.id,
          agentId: listing.agentId,
          customerId: user.id,
          stage: "NEW",
          contactName: user.name,
          contactEmail: user.email,
          contactPhone: contactPhone || null,
          message: message || `Interested in ${listing.title}`,
        },
      });

      if (message) {
        await tx.dealMessage.create({
          data: {
            dealId: deal.id,
            senderRole: user.role === "AGENT" ? "AGENT" : "CUSTOMER",
            senderId: user.id,
            type: "MESSAGE",
            text: message,
          },
        });
      }

      return deal;
    });

    return NextResponse.json(
      { success: true, data: { id: created.id, existing: false } },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/mobile/deals error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to submit inquiry." },
      { status: 500 }
    );
  }
}
