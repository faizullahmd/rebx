import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const items = await prisma.shortlist.findMany({
      where: { customerId: user.id },
      orderBy: { createdAt: "desc" },
      include: {
        listing: {
          include: { images: { orderBy: { sortOrder: "asc" }, take: 1 } },
        },
      },
    });

    return NextResponse.json({
      success: true,
      data: items.map((item) => ({
        id: item.id,
        listingId: item.listingId,
        notes: item.notes,
        createdAt: item.createdAt.toISOString(),
        listing: {
          id: item.listing.id,
          title: item.listing.title,
          price: item.listing.price !== null ? Number(item.listing.price) : null,
          priceDisplay: item.listing.priceDisplay,
          priceOnRequest: item.listing.priceOnRequest,
          currency: item.listing.currency,
          city: item.listing.city,
          addressLine: item.listing.addressLine,
          imageUrl: item.listing.images[0]?.url ?? null,
        },
      })),
    });
  } catch (error) {
    console.error("GET /api/mobile/shortlist error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load shortlist." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const listingId = Number(body?.listingId);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      return NextResponse.json(
        { success: false, error: "Valid listingId is required." },
        { status: 400 }
      );
    }

    const existing = await prisma.shortlist.findUnique({
      where: {
        customerId_listingId: {
          customerId: user.id,
          listingId,
        },
      },
    });

    if (existing) {
      await prisma.shortlist.delete({ where: { id: existing.id } });
      return NextResponse.json({ success: true, data: { saved: false, listingId } });
    }

    const listing = await prisma.listing.findUnique({
      where: { id: listingId },
      select: { id: true },
    });
    if (!listing) {
      return NextResponse.json(
        { success: false, error: "Listing not found." },
        { status: 404 }
      );
    }

    await prisma.shortlist.create({
      data: {
        customerId: user.id,
        listingId,
      },
    });

    return NextResponse.json({ success: true, data: { saved: true, listingId } });
  } catch (error) {
    console.error("POST /api/mobile/shortlist error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update shortlist." },
      { status: 500 }
    );
  }
}
