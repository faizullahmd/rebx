import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

import { loadMobileDealParticipant, mobileError } from "@/lib/mobile-api";
import { bookVisitForParticipant } from "@/lib/data/site-visit-operations";
import { BookSiteVisitSchema } from "@/lib/validation/site-visit";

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
    const parsed = BookSiteVisitSchema.safeParse({
      date: typeof body?.date === "string" ? body.date : "",
      timeSlot: body?.timeSlot,
      visitType: body?.visitType ?? "IN_PERSON",
      notes: typeof body?.notes === "string" ? body.notes : "",
    });
    if (!parsed.success) {
      return mobileError(parsed.error.issues[0]?.message || "Invalid booking details.", 400);
    }

    const { participant, errorResponse } = await loadMobileDealParticipant(user, Number(body?.dealId));
    if (errorResponse) return errorResponse;

    // Mobile keeps one active visit per deal.
    const existingActive = await prisma.siteVisit.findFirst({
      where: { dealId: participant.deal.id, status: { in: ["PENDING", "CONFIRMED"] } },
      orderBy: { date: "desc" },
    });
    if (existingActive) {
      const existingDate = existingActive.date.toISOString().slice(0, 10);
      return mobileError(
        `A ${existingActive.status} site visit is already scheduled for this deal on ${existingDate} at ${existingActive.timeSlot}.`,
        409
      );
    }

    const result = await bookVisitForParticipant(participant, parsed.data);
    if (!result.success || !result.siteVisit) {
      return mobileError(result.message, 409);
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          id: result.siteVisit.id,
          dealId: participant.deal.id,
          date: result.siteVisit.date,
          timeSlot: result.siteVisit.timeSlot,
          visitType: result.siteVisit.visitType,
          status: result.siteVisit.status,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/mobile/site-visits error:", error);
    return mobileError("Failed to schedule site visit.", 500);
  }
}
