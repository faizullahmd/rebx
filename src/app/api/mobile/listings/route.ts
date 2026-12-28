import { NextResponse } from "next/server";
import type { PropertyType, TransactionType } from "@prisma/client";
import { getPublicActiveListings } from "@/lib/data/listings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const city = searchParams.get("city")?.trim() || undefined;
    const minPriceRaw = searchParams.get("minPrice");
    const maxPriceRaw = searchParams.get("maxPrice");
    const bedroomsRaw = searchParams.get("bedrooms");
    const transactionType = (searchParams.get("transactionType")?.trim() || undefined) as
      | TransactionType
      | undefined;
    const propertyType = (searchParams.get("propertyType")?.trim() || undefined) as
      | PropertyType
      | undefined;

    const minPrice = minPriceRaw && Number.isFinite(Number(minPriceRaw)) ? Number(minPriceRaw) : undefined;
    const maxPrice = maxPriceRaw && Number.isFinite(Number(maxPriceRaw)) ? Number(maxPriceRaw) : undefined;
    const bedrooms = bedroomsRaw && Number.isFinite(Number(bedroomsRaw)) ? Number(bedroomsRaw) : undefined;

    const listings = await getPublicActiveListings({
      q,
      city,
      minPrice,
      maxPrice,
      bedrooms,
      transactionType,
      propertyType,
    });

    const serialized = listings.map((l) => ({
      id: l.id,
      slug: l.slug,
      title: l.title,
      price: l.price !== null ? Number(l.price) : null,
      priceDisplay: l.priceDisplay ?? null,
      currency: l.currency,
      priceOnRequest: l.priceOnRequest,
      addressLine: l.addressLine,
      city: l.city,
      state: l.state ?? null,
      country: l.country,
      latitude: l.latitude ?? null,
      longitude: l.longitude ?? null,
      bedrooms: l.bedrooms ?? null,
      bathrooms: l.bathrooms ?? null,
      areaSqFt: l.areaSqFt ?? null,
      transactionType: l.transactionType,
      propertyCategory: l.propertyCategory,
      propertyType: l.propertyType,
      imageUrl: l.images[0]?.url ?? null,
      tagName: l.tag?.name ?? null,
    }));

    return NextResponse.json({
      success: true,
      data: serialized,
    });
  } catch (error) {
    console.error("GET /api/mobile/listings error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load listings." },
      { status: 500 }
    );
  }
}
