import { NextResponse } from "next/server";
import type {
  ListingStatus,
  PropertyCategory,
  PropertyType,
  TransactionType,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<string>(["DRAFT", "ACTIVE", "UNDER_OFFER", "SOLD"]);
const VALID_TRANSACTIONS = new Set<string>(["FOR_SALE", "FOR_RENT", "FOR_LEASE", "AUCTION"]);
const VALID_CATEGORIES = new Set<string>(["RESIDENTIAL", "COMMERCIAL", "LAND_PLOT", "INDUSTRIAL"]);

function canManage(
  user: { id: number; role: string },
  listing: { agentId: number; developerId: number | null }
): boolean {
  if (user.role === "ADMIN") return true;
  if (user.role === "AGENT" && listing.agentId === user.id) return true;
  if (user.role === "DEVELOPER" && listing.developerId === user.id) return true;
  return false;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const listingId = Number(id);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    return NextResponse.json({ success: false, error: "Invalid listing ID." }, { status: 400 });
  }

  const listing = await prisma.listing.findUnique({
    where: { id: listingId },
    include: {
      images: { orderBy: { sortOrder: "asc" } },
      videos: { orderBy: { sortOrder: "asc" } },
    },
  });

  if (!listing) {
    return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
  }
  if (!canManage(user, listing)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({
    success: true,
    data: {
      id: listing.id,
      slug: listing.slug,
      title: listing.title,
      description: listing.description,
      status: listing.status,
      price: listing.price !== null ? Number(listing.price) : null,
      priceOnRequest: listing.priceOnRequest,
      addressLine: listing.addressLine,
      city: listing.city,
      state: listing.state,
      country: listing.country,
      bedrooms: listing.bedrooms,
      bathrooms: listing.bathrooms,
      areaSqFt: listing.areaSqFt,
      transactionType: listing.transactionType,
      propertyCategory: listing.propertyCategory,
      propertyType: listing.propertyType,
      images: listing.images.map((img) => ({ id: img.id, url: img.url })),
      videos: listing.videos.map((v) => ({
        id: v.id,
        url: v.url,
        title: v.title,
      })),
    },
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const listingId = Number(id);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    return NextResponse.json({ success: false, error: "Invalid listing ID." }, { status: 400 });
  }

  const existing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { id: true, agentId: true, developerId: true, price: true },
  });
  if (!existing) {
    return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
  }
  if (!canManage(user, existing)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    const data: Record<string, unknown> = {};

    if (typeof body?.title === "string" && body.title.trim().length >= 4) {
      data.title = body.title.trim();
    }
    if (typeof body?.description === "string" && body.description.trim().length >= 10) {
      data.description = body.description.trim();
    }
    if (typeof body?.addressLine === "string" && body.addressLine.trim()) {
      data.addressLine = body.addressLine.trim();
    }
    if (typeof body?.city === "string" && body.city.trim()) {
      data.city = body.city.trim();
    }
    if (typeof body?.state === "string") {
      data.state = body.state.trim() || null;
    }
    if (body?.price !== undefined) {
      const p = body.price === "" || body.price === null ? null : Number(body.price);
      data.price = p !== null && Number.isFinite(p) && p > 0 ? p : null;
      data.priceOnRequest = data.price === null;
      // The web shows priceDisplay ("1.5 Cr") ahead of price, so drop it when the price changes.
      if (data.price !== (existing.price === null ? null : Number(existing.price))) {
        data.priceDisplay = null;
      }
    }
    if (body?.bedrooms !== undefined) {
      data.bedrooms =
        body.bedrooms === "" || body.bedrooms === null ? null : Number(body.bedrooms);
    }
    if (body?.bathrooms !== undefined) {
      data.bathrooms =
        body.bathrooms === "" || body.bathrooms === null ? null : Number(body.bathrooms);
    }
    if (body?.areaSqFt !== undefined) {
      data.areaSqFt =
        body.areaSqFt === "" || body.areaSqFt === null ? null : Number(body.areaSqFt);
    }
    if (typeof body?.status === "string" && VALID_STATUSES.has(body.status)) {
      data.status = body.status as ListingStatus;
    }
    if (
      typeof body?.transactionType === "string" &&
      VALID_TRANSACTIONS.has(body.transactionType)
    ) {
      data.transactionType = body.transactionType as TransactionType;
    }
    if (
      typeof body?.propertyCategory === "string" &&
      VALID_CATEGORIES.has(body.propertyCategory)
    ) {
      data.propertyCategory = body.propertyCategory as PropertyCategory;
    }
    if (typeof body?.propertyType === "string" && body.propertyType.trim()) {
      data.propertyType = body.propertyType.trim() as PropertyType;
    }

    const imageUrls: string[] | null = Array.isArray(body?.imageUrls)
      ? body.imageUrls.filter(
          (u: unknown): u is string =>
            typeof u === "string" &&
            (u.startsWith("https://") || u.startsWith("http://") || u.startsWith("/uploads/"))
        )
      : null;

    const updated = await prisma.$transaction(async (tx) => {
      if (imageUrls !== null) {
        await tx.listingImage.deleteMany({ where: { listingId } });
        if (imageUrls.length > 0) {
          await tx.listingImage.createMany({
            data: imageUrls.map((url, idx) => ({ listingId, url, sortOrder: idx })),
          });
        }
      }
      return tx.listing.update({
        where: { id: listingId },
        data,
        select: { id: true, title: true, status: true },
      });
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    console.error("PATCH /api/mobile/my-listings/[id] error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update property." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const listingId = Number(id);
  if (!Number.isInteger(listingId) || listingId <= 0) {
    return NextResponse.json({ success: false, error: "Invalid listing ID." }, { status: 400 });
  }

  const existing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { id: true, agentId: true, developerId: true },
  });
  if (!existing) {
    return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
  }
  if (!canManage(user, existing)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  await prisma.listing.delete({ where: { id: listingId } });
  return NextResponse.json({ success: true, data: { deleted: true, id: listingId } });
}
