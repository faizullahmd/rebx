import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { submitReview } from "@/lib/data/reviews";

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
    where: { listingId, isVerified: true },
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

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true, agentId: true },
    });
    if (!listing) {
      return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
    }

    const result = await submitReview(
      user,
      { agentId: listing.agentId, listingId: listing.id },
      { rating: body?.rating ?? 5, comment: body?.comment },
    );
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    revalidatePath("/admin/dashboard/reviews");

    return NextResponse.json(
      {
        success: true,
        data: { ...result.review, createdAt: result.review.createdAt.toISOString() },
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
