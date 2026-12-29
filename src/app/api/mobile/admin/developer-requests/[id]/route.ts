import { NextResponse } from "next/server";
import type { DeveloperRequestStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

import {
  approvePendingDeveloperRequest,
  rejectDeveloperRequestById,
} from "@/lib/data/developer-requests";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (user.role !== "ADMIN") {
    return NextResponse.json({ success: false, error: "Admin access required." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const reqId = Number(id);
    if (!Number.isInteger(reqId) || reqId <= 0) {
      return NextResponse.json({ success: false, error: "Invalid request ID." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const decision =
      body?.decision === "APPROVED" || body?.decision === "REJECTED"
        ? (body.decision as DeveloperRequestStatus)
        : null;
    const reason = typeof body?.reason === "string" ? body.reason.trim() : null;

    if (!decision) {
      return NextResponse.json(
        { success: false, error: "decision must be APPROVED or REJECTED." },
        { status: 400 }
      );
    }

    const existing = await prisma.developerRequest.findUnique({
      where: { id: reqId },
      select: { id: true, status: true, contactEmail: true },
    });
    if (!existing) {
      return NextResponse.json({ success: false, error: "Request not found." }, { status: 404 });
    }

    if (existing.status !== "PENDING") {
      return NextResponse.json(
        { success: false, error: `Request is already ${existing.status.toLowerCase()}.` },
        { status: 409 }
      );
    }

    if (decision === "APPROVED") {
      const taken = await prisma.user.findUnique({
        where: { email: existing.contactEmail },
        select: { id: true },
      });
      if (taken) {
        return NextResponse.json(
          {
            success: false,
            error: "An account with this email already exists. Resolve it from the Users page on the web.",
          },
          { status: 409 }
        );
      }
      await approvePendingDeveloperRequest(reqId, req.headers.get("host"));
    } else {
      await rejectDeveloperRequestById(reqId, reason || null);
    }

    return NextResponse.json({ success: true, data: { id: reqId, status: decision } });
  } catch (error) {
    console.error("POST /api/mobile/admin/developer-requests/[id] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update developer request." },
      { status: 500 }
    );
  }
}
