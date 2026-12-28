import { NextResponse } from "next/server";
import type {
  ListingStatus,
  PropertyCategory,
  PropertyType,
  TransactionType,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

import { sendListingSubmittedEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<string>(["DRAFT", "ACTIVE", "UNDER_OFFER", "SOLD"]);
const VALID_TRANSACTIONS = new Set<string>(["FOR_SALE", "FOR_RENT", "FOR_LEASE", "AUCTION"]);
const VALID_CATEGORIES = new Set<string>(["RESIDENTIAL", "COMMERCIAL", "LAND_PLOT", "INDUSTRIAL"]);

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 120);
  return `${base || "property"}-${Date.now().toString(36)}`;
}

export async function GET(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!["AGENT", "DEVELOPER", "ADMIN"].includes(user.role)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  try {
    const where =
      user.role === "ADMIN"
        ? {}
        : user.role === "DEVELOPER"
          ? { developerId: user.id }
          : { agentId: user.id };

    const listings = await prisma.listing.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 100,
      include: {
        images: { orderBy: { sortOrder: "asc" }, take: 1 },
        _count: { select: { videos: true, deals: true } },
      },
    });

    return NextResponse.json({
      success: true,
      data: listings.map((l) => ({
        id: l.id,
        slug: l.slug,
        title: l.title,
        status: l.status,
        price: l.price !== null ? Number(l.price) : null,
        priceDisplay: l.priceDisplay,
        priceOnRequest: l.priceOnRequest,
        currency: l.currency,
        city: l.city,
        addressLine: l.addressLine,
        bedrooms: l.bedrooms,
        bathrooms: l.bathrooms,
        areaSqFt: l.areaSqFt,
        transactionType: l.transactionType,
        propertyCategory: l.propertyCategory,
        propertyType: l.propertyType,
        imageUrl: l.images[0]?.url ?? null,
        videoCount: l._count.videos,
        dealCount: l._count.deals,
        updatedAt: l.updatedAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("GET /api/mobile/my-listings error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load your properties." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!["AGENT", "DEVELOPER", "ADMIN"].includes(user.role)) {
    return NextResponse.json(
      { success: false, error: "Only agents, developers, or admins can create listings." },
      { status: 403 }
    );
  }

  if (!user.username) {
    return NextResponse.json(
      {
        success: false,
        error: "Set a unique portfolio username in your profile before creating a listing.",
      },
      { status: 400 }
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const description = typeof body?.description === "string" ? body.description.trim() : "";
    const addressLine = typeof body?.addressLine === "string" ? body.addressLine.trim() : "";
    const city = typeof body?.city === "string" ? body.city.trim() : "";
    const state = typeof body?.state === "string" ? body.state.trim() || null : null;
    const country = typeof body?.country === "string" && body.country.trim() ? body.country.trim() : "India";

    if (title.length < 4 || description.length < 10 || !addressLine || !city) {
      return NextResponse.json(
        {
          success: false,
          error: "Title (min 4 chars), description (min 10 chars), address, and city are required.",
        },
        { status: 400 }
      );
    }

    const rawPrice = body?.price !== undefined && body?.price !== "" ? Number(body.price) : null;
    const price = rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
    const priceOnRequest = Boolean(body?.priceOnRequest) || price === null;
    const bedrooms =
      body?.bedrooms !== undefined && body?.bedrooms !== "" && Number.isFinite(Number(body.bedrooms))
        ? Number(body.bedrooms)
        : null;
    const bathrooms =
      body?.bathrooms !== undefined && body?.bathrooms !== "" && Number.isFinite(Number(body.bathrooms))
        ? Number(body.bathrooms)
        : null;
    const areaSqFt =
      body?.areaSqFt !== undefined && body?.areaSqFt !== "" && Number.isFinite(Number(body.areaSqFt))
        ? Number(body.areaSqFt)
        : null;

    const status = (
      VALID_STATUSES.has(body?.status) ? body.status : "DRAFT"
    ) as ListingStatus;
    const transactionType = (
      VALID_TRANSACTIONS.has(body?.transactionType) ? body.transactionType : "FOR_SALE"
    ) as TransactionType;
    const propertyCategory = (
      VALID_CATEGORIES.has(body?.propertyCategory) ? body.propertyCategory : "RESIDENTIAL"
    ) as PropertyCategory;
    const propertyType = (
      typeof body?.propertyType === "string" && body.propertyType.trim()
        ? body.propertyType.trim()
        : "APARTMENT"
    ) as PropertyType;

    const imageUrls: string[] = Array.isArray(body?.imageUrls)
      ? body.imageUrls.filter(
          (u: unknown): u is string =>
            typeof u === "string" &&
            (u.startsWith("https://") || u.startsWith("http://") || u.startsWith("/uploads/"))
        )
      : [];

    const created = await prisma.listing.create({
      data: {
        slug: slugify(title),
        title,
        description,
        price,
        priceOnRequest,
        currency: "INR",
        addressLine,
        city,
        state,
        country,
        bedrooms,
        bathrooms,
        areaSqFt,
        status,
        transactionType,
        propertyCategory,
        propertyType,
        agentId: user.id,
        ...(user.role === "DEVELOPER" ? { developerId: user.id } : {}),
        ...(imageUrls.length > 0
          ? {
              images: {
                create: imageUrls.map((url, index) => ({ url, sortOrder: index })),
              },
            }
          : {}),
      },
      select: { id: true, slug: true, title: true, status: true },
    });

    const host = req.headers.get("host") ?? "";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const dashboard = user.role === "DEVELOPER" ? "developer" : "agent";
    await sendListingSubmittedEmail(user.email, {
      agentName: user.name,
      listingTitle: created.title,
      listingUrl: `${protocol}://${host}/${dashboard}/dashboard/listings/${created.id}/edit`,
    }).catch((err) => console.warn("Mobile listing submitted email skipped:", err));

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/mobile/my-listings error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to create property listing." },
      { status: 500 }
    );
  }
}
