import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const listingId = Number(id);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    return NextResponse.json({ success: false, error: "Invalid listing ID." }, { status: 400 });
  }

  const reviews = await prisma.review.findMany({
    where: { listingId },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: {
      id: true,
      name: true,
      role: true,
      rating: true,
      comment: true,
      createdAt: true,
    },
  });

  return NextResponse.json({
    success: true,
    data: reviews.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  });
}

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
    const listingId = Number(id);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      return NextResponse.json({ success: false, error: "Invalid listing ID." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const rating = Math.min(5, Math.max(1, Math.round(Number(body?.rating || 5))));
    const comment = typeof body?.comment === "string" ? body.comment.trim() : "";

    if (comment.length < 5) {
      return NextResponse.json(
        { success: false, error: "Please write at least 5 characters for your review." },
        { status: 400 }
      );
    }

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, agentId: true },
    });
    if (!listing) {
      return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
    }

    const review = await prisma.review.create({
      data: {
        name: user.name,
        role: user.role === "CUSTOMER" ? "Verified Buyer" : user.role,
        rating,
        comment,
        agentId: listing.agentId,
        listingId: listing.id,
        isVerified: true,
      },
      select: {
        id: true,
        name: true,
        role: true,
        rating: true,
        comment: true,
        createdAt: true,
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: { ...review, createdAt: review.createdAt.toISOString() },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/mobile/listings/[id]/reviews error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to submit review." },
      { status: 500 }
    );
  }
}
