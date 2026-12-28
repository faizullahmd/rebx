import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ listingId: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { listingId: rawId } = await context.params;
    const listingId = Number(rawId);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      return NextResponse.json({ success: false, error: "Invalid listing ID." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 1000) : "";

    const existing = await prisma.shortlist.findUnique({
      where: {
        customerId_listingId: {
          customerId: user.id,
          listingId,
        },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Property is not in your shortlist." },
        { status: 404 }
      );
    }

    const updated = await prisma.shortlist.update({
      where: { id: existing.id },
      data: { notes: notes || null },
      select: { listingId: true, notes: true },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    console.error("PATCH /api/mobile/shortlist/[listingId] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to save note." },
      { status: 500 }
    );
  }
}
