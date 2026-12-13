import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getPublicAppOrigin } from "@/lib/security/oauth-state";

const ALLOWLISTED_UTM_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;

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
        status: true,
      },
    });

    // Public listing visibility rules: only ACTIVE and UNDER_OFFER listings are publicly accessible
    if (!listing || (listing.status !== "ACTIVE" && listing.status !== "UNDER_OFFER")) {
      return new NextResponse("Listing not found", { status: 404 });
    }

    // Canonical destination URL: /listings/[slug]
    const destinationUrl = new URL(`/listings/${encodeURIComponent(listing.slug)}`, getPublicAppOrigin(request));

    // Apply default attribution, allowing incoming allowlisted UTM overrides
    const incomingParams = request.nextUrl.searchParams;
    destinationUrl.searchParams.set(
      "utm_source",
      incomingParams.get("utm_source")?.trim() || "whatsapp"
    );
    destinationUrl.searchParams.set(
      "utm_medium",
      incomingParams.get("utm_medium")?.trim() || "agent_share"
    );

    // Preserve only explicitly allowlisted additional tracking parameters
    for (const key of ["utm_campaign", "utm_term", "utm_content"] as const) {
      const val = incomingParams.get(key)?.trim();
      if (val) {
        destinationUrl.searchParams.set(key, val);
      }
    }

    // HTTP 307 temporary redirect
    return NextResponse.redirect(destinationUrl, 307);
  } catch (error) {
    console.error("[Property Details Redirect Error]", error);
    return new NextResponse("Internal server error", { status: 500 });
  }
}
