import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ username: string }> }
) {
  try {
    const { username } = await context.params;
    const clean = username.trim().toLowerCase();
    if (!clean) {
      return NextResponse.json({ success: false, error: "Username is required." }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { username: clean },
      select: {
        id: true,
        name: true,
        username: true,
        role: true,
        agentProfile: {
          select: { agencyName: true, licenseNo: true, phone: true, bio: true },
        },
        developerProfile: {
          select: { companyName: true, phone: true, website: true },
        },
      },
    });

    if (!user || (user.role !== "AGENT" && user.role !== "DEVELOPER")) {
      return NextResponse.json({ success: false, error: "Portfolio not found." }, { status: 404 });
    }

    const listingsWhere =
      user.role === "DEVELOPER"
        ? { developerId: user.id, status: "ACTIVE" as const }
        : { agentId: user.id, status: "ACTIVE" as const };

    const [listings, reviews] = await Promise.all([
      prisma.listing.findMany({
        where: listingsWhere,
        orderBy: { updatedAt: "desc" },
        take: 30,
        include: { images: { orderBy: { sortOrder: "asc" }, take: 1 } },
      }),
      prisma.review.findMany({
        where: { agentId: user.id, isVerified: true },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          name: true,
          rating: true,
          comment: true,
          createdAt: true,
        },
      }),
    ]);

    const avgRating =
      reviews.length > 0
        ? Number((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1))
        : null;

    return NextResponse.json({
      success: true,
      data: {
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          role: user.role,
          agencyName: user.agentProfile?.agencyName ?? null,
          licenseNo: user.agentProfile?.licenseNo ?? null,
          bio: user.agentProfile?.bio ?? null,
          phone: user.agentProfile?.phone ?? user.developerProfile?.phone ?? null,
          companyName: user.developerProfile?.companyName ?? null,
          website: user.developerProfile?.website ?? null,
        },
        avgRating,
        reviewCount: reviews.length,
        reviews: reviews.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        listings: listings.map((l) => ({
          id: l.id,
          title: l.title,
          price: l.price !== null ? Number(l.price) : null,
          priceDisplay: l.priceDisplay,
          priceOnRequest: l.priceOnRequest,
          currency: l.currency,
          city: l.city,
          addressLine: l.addressLine,
          bedrooms: l.bedrooms,
          areaSqFt: l.areaSqFt,
          imageUrl: l.images[0]?.url ?? null,
        })),
      },
    });
  } catch (error) {
    console.error("GET /api/mobile/portfolio/[username] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load portfolio." },
      { status: 500 }
    );
  }
}
