import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getPublicAppOrigin } from "@/lib/security/oauth-state";
import { hasValidCoordinates, formatDisplayAddress, formatSearchQuery } from "@/lib/maps";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug: rawSlug } = await context.params;
    if (!rawSlug || typeof rawSlug !== "string" || !rawSlug.trim()) {
      return new NextResponse("Listing not found", { status: 404 });
    }

    const slug = decodeURIComponent(rawSlug).trim().toLowerCase();

    const listing = await prisma.listing.findUnique({
      where: { slug },
      select: {
        slug: true,
        title: true,
        status: true,
        latitude: true,
        longitude: true,
        addressLine: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
      },
    });

    // Public listing visibility rules: only ACTIVE and UNDER_OFFER listings are publicly accessible
    if (!listing || (listing.status !== "ACTIVE" && listing.status !== "UNDER_OFFER")) {
      return new NextResponse("Listing not found", { status: 404 });
    }

    // 1. Prefer valid latitude and longitude coordinates when available
    if (hasValidCoordinates(listing)) {
      const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${listing.latitude},${listing.longitude}`;
      return NextResponse.redirect(mapsUrl, 307);
    }

    // 2. If valid coordinates are unavailable, construct Google Maps search URL from the saved property address
    const addressQuery = formatSearchQuery(listing) || formatDisplayAddress(listing);
    if (addressQuery && addressQuery.trim()) {
      const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressQuery.trim())}`;
      return NextResponse.redirect(mapsUrl, 307);
    }

    // 3. If no valid location information exists, redirect safely to canonical property details page
    const fallbackUrl = new URL(`/listings/${encodeURIComponent(listing.slug)}`, getPublicAppOrigin(request));
    return NextResponse.redirect(fallbackUrl, 307);
  } catch (error) {
    console.error("[Property Location Redirect Error]", error);
    return new NextResponse("Internal server error", { status: 500 });
  }
}
