import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { mobileError } from "@/lib/mobile-api";
import { cancelVisit, confirmVisit } from "@/lib/data/site-visit-operations";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) return mobileError("Unauthorized", 401);

  try {
    const { id } = await context.params;
    const visitId = Number(id);
    if (!Number.isInteger(visitId) || visitId <= 0) {
      return mobileError("Invalid visit ID.", 400);
    }

    const body = await req.json().catch(() => null);
    if (body?.status !== "CONFIRMED" && body?.status !== "CANCELLED") {
      return mobileError("Status must be CONFIRMED or CANCELLED.", 400);
    }

    const visit = await prisma.siteVisit.findUnique({
      where: { id: visitId },
      select: { agentId: true, customerId: true },
    });
    if (!visit) return mobileError("Site visit not found.", 404);

    const isStaff = user.role === "ADMIN" || visit.agentId === user.id;
    const mayAct = isStaff || (body.status === "CANCELLED" && visit.customerId === user.id);
    if (!mayAct) return mobileError("Forbidden", 403);

    const result =
      body.status === "CONFIRMED"
        ? await confirmVisit(user, visitId)
        : await cancelVisit(user, visitId, undefined, { allowCustomer: true });
    if (!result.success) return mobileError(result.message, 409);

    return NextResponse.json({ success: true, data: { id: visitId, status: body.status } });
  } catch (error) {
    console.error("PATCH /api/mobile/site-visits/[id] error:", error);
    return mobileError("Failed to update site visit.", 500);
  }
}
