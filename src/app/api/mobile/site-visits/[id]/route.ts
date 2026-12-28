import { NextResponse } from "next/server";
import type { SiteVisitStatus } from "@prisma/client";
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
    const visitId = Number(id);
    if (!Number.isInteger(visitId) || visitId <= 0) {
      return NextResponse.json({ success: false, error: "Invalid visit ID." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const nextStatus =
      body?.status === "CONFIRMED" || body?.status === "CANCELLED"
        ? (body.status as SiteVisitStatus)
        : null;

    if (!nextStatus) {
      return NextResponse.json(
        { success: false, error: "Status must be CONFIRMED or CANCELLED." },
        { status: 400 }
      );
    }

    const visit = await prisma.siteVisit.findUnique({
      where: { id: visitId },
      select: {
        id: true,
        dealId: true,
        agentId: true,
        customerId: true,
        date: true,
        timeSlot: true,
        status: true,
      },
    });
    if (!visit) {
      return NextResponse.json({ success: false, error: "Site visit not found." }, { status: 404 });
    }

    const isAgentOrAdmin = user.role === "ADMIN" || visit.agentId === user.id;
    const isCustomer = visit.customerId === user.id;

    if (nextStatus === "CONFIRMED" && !isAgentOrAdmin) {
      return NextResponse.json(
        { success: false, error: "Only the assigned agent or admin can confirm a site visit." },
        { status: 403 }
      );
    }
    if (nextStatus === "CANCELLED" && !isAgentOrAdmin && !isCustomer) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const v = await tx.siteVisit.update({
        where: { id: visitId },
        data: { status: nextStatus },
        select: { id: true, status: true },
      });

      const dateStr = visit.date.toISOString().slice(0, 10);
      await tx.dealMessage.create({
        data: {
          dealId: visit.dealId,
          senderRole: isAgentOrAdmin ? "AGENT" : "CUSTOMER",
          senderId: user.id,
          type: "EVENT",
          text: `Site visit on ${dateStr} at ${visit.timeSlot} was ${nextStatus.toLowerCase()}.`,
        },
      });

      return v;
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    console.error("PATCH /api/mobile/site-visits/[id] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update site visit." },
      { status: 500 }
    );
  }
}
