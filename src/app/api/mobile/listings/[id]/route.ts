import { NextResponse } from "next/server";
import { getListingById } from "@/lib/data/listings";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const listingId = Number(id);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      return NextResponse.json(
        { success: false, error: "Invalid listing ID." },
        { status: 400 }
      );
    }

    const listing = await getListingById(listingId);
    if (!listing) {
      return NextResponse.json(
        { success: false, error: "Listing not found." },
        { status: 404 }
      );
    }

    if (listing.status !== "ACTIVE") {
      const user = await getMobileAuthUser(req);
      // The same people who see it under My Listings.
      const isOwnerOrAdmin =
        user &&
        (user.role === "ADMIN" || listing.agent?.id === user.id || listing.developerId === user.id);
      if (!isOwnerOrAdmin) {
        return NextResponse.json(
          { success: false, error: "Listing not found." },
          { status: 404 }
        );
      }
    }

    const agentRecord = listing.agent
      ? await prisma.user.findUnique({
          where: { id: listing.agent.id },
          select: { username: true },
        })
      : null;

    return NextResponse.json({
      success: true,
      data: {
        id: listing.id,
        slug: listing.slug,
        title: listing.title,
        description: listing.description,
        price: listing.price !== null ? Number(listing.price) : null,
        priceDisplay: listing.priceDisplay ?? null,
        currency: listing.currency,
        priceOnRequest: listing.priceOnRequest,
        addressLine: listing.addressLine,
        city: listing.city,
        state: listing.state ?? null,
        country: listing.country,
        postalCode: listing.postalCode ?? null,
        latitude: listing.latitude ?? null,
        longitude: listing.longitude ?? null,
        bedrooms: listing.bedrooms ?? null,
        bathrooms: listing.bathrooms ?? null,
        areaSqFt: listing.areaSqFt ?? null,
        reraId: listing.reraId ?? null,
        avgPricePerSqFt: listing.avgPricePerSqFt ?? null,
        possessionStarts: listing.possessionStarts ?? null,
        transactionType: listing.transactionType,
        propertyCategory: listing.propertyCategory,
        propertyType: listing.propertyType,
        tagName: listing.tag?.name ?? null,
        images: listing.images.map((img) => ({ id: img.id, url: img.url })),
        videos: listing.videos.map((v) => ({
          id: v.id,
          url: v.url,
          title: v.title ?? null,
        })),
        agent: listing.agent
          ? {
              id: listing.agent.id,
              name: listing.agent.name,
              email: listing.agent.email,
              username: agentRecord?.username ?? null,
            }
          : null,
      },
    });
  } catch (error) {
    console.error("GET /api/mobile/listings/[id] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load listing details." },
      { status: 500 }
    );
  }
}
