import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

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
          : { customerId: user.id };

    const visits = await prisma.siteVisit.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 100,
      include: {
        listing: { select: { id: true, title: true, city: true, addressLine: true } },
        agent: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true } },
      },
    });

    const todayStr = getTodayIsoDate();
    const mapped = visits.map((v) => ({
      id: v.id,
      dealId: v.dealId,
      date: v.date.toISOString().slice(0, 10),
      timeSlot: v.timeSlot,
      visitType: v.visitType,
      status: v.status,
      notes: v.notes,
      listing: v.listing,
      agent: v.agent,
      customer: v.customer,
    }));

    // Sort: upcoming active visits (soonest first), then past/cancelled (newest first)
    const upcoming = mapped
      .filter((v) => v.date >= todayStr && v.status !== "CANCELLED")
      .sort((a, b) => a.date.localeCompare(b.date) || a.timeSlot.localeCompare(b.timeSlot));

    const pastOrCancelled = mapped
      .filter((v) => v.date < todayStr || v.status === "CANCELLED")
      .sort((a, b) => b.date.localeCompare(a.date));

    return NextResponse.json({
      success: true,
      data: [...upcoming, ...pastOrCancelled],
    });
  } catch (error) {
    console.error("GET /api/mobile/site-visits error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load site visits." },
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
    const dealId = Number(body?.dealId);
    const dateStr = typeof body?.date === "string" ? body.date.trim() : "";
    const timeSlot = typeof body?.timeSlot === "string" ? body.timeSlot.trim() : "";
    const visitType =
      body?.visitType === "VIRTUAL" ? "VIRTUAL" : "IN_PERSON";
    const notes = typeof body?.notes === "string" ? body.notes.trim() : null;

    if (!Number.isInteger(dealId) || dealId <= 0 || !dateStr || !timeSlot) {
      return NextResponse.json(
        { success: false, error: "dealId, date (YYYY-MM-DD), and timeSlot are required." },
        { status: 400 }
      );
    }

    const parsedDate = new Date(`${dateStr}T00:00:00.000Z`);
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json(
        { success: false, error: "Invalid date format. Use YYYY-MM-DD." },
        { status: 400 }
      );
    }

    const todayStr = getTodayIsoDate();
    if (dateStr < todayStr) {
      return NextResponse.json(
        { success: false, error: "Please choose today or a future date." },
        { status: 400 }
      );
    }

    const deal = await prisma.deal.findUnique({
      where: { id: dealId },
      select: { id: true, listingId: true, agentId: true, customerId: true },
    });

    if (!deal) {
      return NextResponse.json({ success: false, error: "Deal not found." }, { status: 404 });
    }

    if (
      user.role !== "ADMIN" &&
      deal.agentId !== user.id &&
      deal.customerId !== user.id
    ) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    // Duplicate protection: block requesting another active visit for the same deal
    const existingActive = await prisma.siteVisit.findFirst({
      where: {
        dealId: deal.id,
        status: { in: ["PENDING", "CONFIRMED"] },
      },
      orderBy: { date: "desc" },
    });

    if (existingActive) {
      const existingDate = existingActive.date.toISOString().slice(0, 10);
      return NextResponse.json(
        {
          success: false,
          error: `A ${existingActive.status} site visit is already scheduled for this deal on ${existingDate} at ${existingActive.timeSlot}.`,
        },
        { status: 409 }
      );
    }

    const customerId = deal.customerId ?? user.id;
    const senderRole = deal.agentId === user.id ? "AGENT" : "CUSTOMER";

    const visit = await prisma.$transaction(async (tx) => {
      const created = await tx.siteVisit.create({
        data: {
          dealId: deal.id,
          listingId: deal.listingId,
          customerId,
          agentId: deal.agentId,
          date: parsedDate,
          timeSlot,
          visitType,
          status: "PENDING",
          notes: notes || null,
        },
      });

      await tx.dealMessage.create({
        data: {
          dealId: deal.id,
          senderRole,
          senderId: user.id,
          type: "MESSAGE",
          text: `Site visit requested for ${dateStr} at ${timeSlot} (${visitType.replace("_", " ")})${notes ? ` — Note: ${notes}` : ""}.`,
        },
      });

      return created;
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: visit.id,
          dealId: visit.dealId,
          date: visit.date.toISOString().slice(0, 10),
          timeSlot: visit.timeSlot,
          visitType: visit.visitType,
          status: visit.status,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/mobile/site-visits error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to schedule site visit." },
      { status: 500 }
    );
  }
}
