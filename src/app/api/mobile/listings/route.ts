import { NextResponse } from "next/server";
import type {
  AvailabilityStatus,
  FacingDirection,
  FurnishingStatus,
  PropertyCategory,
  PropertyType,
  TransactionType,
} from "@prisma/client";
import {
  LISTING_SORT_OPTIONS,
  searchPublicActiveListings,
  type ListingSortOption,
  type LocalityFilter,
  type PropertyAgeRangeToken,
} from "@/lib/data/listings";
import {
  AVAILABILITY_LABELS,
  CATEGORY_LABELS,
  FACING_LABELS,
  FURNISHING_LABELS,
  PROPERTY_TYPE_LABELS,
  TRANSACTION_TYPES,
} from "@/lib/property-taxonomy";

export const dynamic = "force-dynamic";

const VALID_TRANSACTION_TYPES = new Set<string>(TRANSACTION_TYPES);
const VALID_CATEGORIES = new Set<string>(Object.keys(CATEGORY_LABELS));
const VALID_PROPERTY_TYPES = new Set<string>(Object.keys(PROPERTY_TYPE_LABELS));
const VALID_FURNISHING = new Set<string>(Object.keys(FURNISHING_LABELS));
const VALID_AVAILABILITY = new Set<string>(Object.keys(AVAILABILITY_LABELS));
const VALID_FACING = new Set<string>(Object.keys(FACING_LABELS));
const VALID_SORTS = new Set<string>(LISTING_SORT_OPTIONS);

const VALID_BHK_TOKENS = new Set<string>(["0", "1", "2", "3", "4", "4+"]);
const VALID_AGE_RANGES = new Set<string>(["new", "0-5", "5-10", "10-15", "15+"]);

function parseCsvParam(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function parseLocalitiesParam(raw: string | null): LocalityFilter[] {
  const entries = parseCsvParam(raw);
  const seen = new Set<string>();
  const out: LocalityFilter[] = [];
  for (const entry of entries) {
    const [rawLoc, rawCity] = entry.split("::");
    const locality = rawLoc?.trim() ?? "";
    const city = rawCity?.trim() || undefined;
    if (!locality) continue;
    const key = `${locality.toLowerCase()}::${(city ?? "").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ locality, city });
  }
  return out;
}

function parseEnumParam<T extends string>(
  raw: string | null,
  allowed: Set<string>,
  label: string
): { value?: T; error?: string } {
  const trimmed = raw?.trim();
  if (!trimmed) return {};
  if (!allowed.has(trimmed)) {
    return { error: `Invalid ${label}: "${trimmed}".` };
  }
  return { value: trimmed as T };
}

function parseNumberParam(
  raw: string | null,
  label: string,
  options: { integer?: boolean; min?: number; max?: number } = {}
): { value?: number; error?: string } {
  const trimmed = raw?.trim();
  if (!trimmed) return {};
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { error: `Invalid ${label}: must be a valid number.` };
  }
  if (options.integer && !Number.isInteger(parsed)) {
    return { error: `Invalid ${label}: must be a whole number.` };
  }
  const min = options.min ?? 0;
  if (parsed < min) {
    return { error: `Invalid ${label}: must be at least ${min}.` };
  }
  if (options.max !== undefined && parsed > options.max) {
    return { error: `Invalid ${label}: must be at most ${options.max}.` };
  }
  return { value: parsed };
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const city = searchParams.get("city")?.trim() || undefined;
    const citiesRaw = parseCsvParam(searchParams.get("cities"));
    const cities = citiesRaw.length > 0 ? citiesRaw : undefined;
    const localitiesRaw = parseLocalitiesParam(searchParams.get("localities"));
    const localities = localitiesRaw.length > 0 ? localitiesRaw : undefined;
    const tag = searchParams.get("tag")?.trim() || undefined;

    const propertyTypesRaw = parseCsvParam(searchParams.get("propertyTypes"));
    for (const pt of propertyTypesRaw) {
      if (!VALID_PROPERTY_TYPES.has(pt)) {
        return NextResponse.json(
          { success: false, error: `Invalid propertyTypes value: "${pt}".` },
          { status: 400 }
        );
      }
    }
    const propertyTypes =
      propertyTypesRaw.length > 0 ? (propertyTypesRaw as PropertyType[]) : undefined;

    const bedroomsListRaw = parseCsvParam(searchParams.get("bedroomsList"));
    for (const b of bedroomsListRaw) {
      if (!VALID_BHK_TOKENS.has(b)) {
        return NextResponse.json(
          { success: false, error: `Invalid bedroomsList value: "${b}".` },
          { status: 400 }
        );
      }
    }
    const bedroomsList = bedroomsListRaw.length > 0 ? bedroomsListRaw : undefined;

    const furnishingsRaw = parseCsvParam(searchParams.get("furnishings"));
    for (const f of furnishingsRaw) {
      if (!VALID_FURNISHING.has(f)) {
        return NextResponse.json(
          { success: false, error: `Invalid furnishings value: "${f}".` },
          { status: 400 }
        );
      }
    }
    const furnishings =
      furnishingsRaw.length > 0 ? (furnishingsRaw as FurnishingStatus[]) : undefined;

    const availabilitiesRaw = parseCsvParam(searchParams.get("availabilities"));
    for (const a of availabilitiesRaw) {
      if (!VALID_AVAILABILITY.has(a)) {
        return NextResponse.json(
          { success: false, error: `Invalid availabilities value: "${a}".` },
          { status: 400 }
        );
      }
    }
    const availabilities =
      availabilitiesRaw.length > 0 ? (availabilitiesRaw as AvailabilityStatus[]) : undefined;

    const facingsRaw = parseCsvParam(searchParams.get("facings"));
    for (const fc of facingsRaw) {
      if (!VALID_FACING.has(fc)) {
        return NextResponse.json(
          { success: false, error: `Invalid facings value: "${fc}".` },
          { status: 400 }
        );
      }
    }
    const facings =
      facingsRaw.length > 0 ? (facingsRaw as FacingDirection[]) : undefined;

    const propertyAgeRangesRaw = parseCsvParam(searchParams.get("propertyAgeRanges"));
    for (const ar of propertyAgeRangesRaw) {
      if (!VALID_AGE_RANGES.has(ar)) {
        return NextResponse.json(
          { success: false, error: `Invalid propertyAgeRanges value: "${ar}".` },
          { status: 400 }
        );
      }
    }
    const propertyAgeRanges =
      propertyAgeRangesRaw.length > 0
        ? (propertyAgeRangesRaw as PropertyAgeRangeToken[])
        : undefined;

    const transactionType = parseEnumParam<TransactionType>(
      searchParams.get("transactionType"),
      VALID_TRANSACTION_TYPES,
      "transactionType"
    );
    const propertyCategory = parseEnumParam<PropertyCategory>(
      searchParams.get("propertyCategory"),
      VALID_CATEGORIES,
      "propertyCategory"
    );
    const propertyType = parseEnumParam<PropertyType>(
      searchParams.get("propertyType"),
      VALID_PROPERTY_TYPES,
      "propertyType"
    );
    const furnishing = parseEnumParam<FurnishingStatus>(
      searchParams.get("furnishing"),
      VALID_FURNISHING,
      "furnishing"
    );
    const availability = parseEnumParam<AvailabilityStatus>(
      searchParams.get("availability"),
      VALID_AVAILABILITY,
      "availability"
    );
    const facing = parseEnumParam<FacingDirection>(
      searchParams.get("facing"),
      VALID_FACING,
      "facing"
    );
    const sort = parseEnumParam<ListingSortOption>(
      searchParams.get("sort"),
      VALID_SORTS,
      "sort"
    );

    const minPrice = parseNumberParam(searchParams.get("minPrice"), "minPrice", { min: 0 });
    const maxPrice = parseNumberParam(searchParams.get("maxPrice"), "maxPrice", { min: 0 });
    const bedrooms = parseNumberParam(searchParams.get("bedrooms"), "bedrooms", {
      integer: true,
      min: 0,
    });
    const bathrooms = parseNumberParam(searchParams.get("bathrooms"), "bathrooms", {
      integer: true,
      min: 0,
    });
    const minArea = parseNumberParam(searchParams.get("minArea"), "minArea", {
      integer: true,
      min: 0,
    });
    const maxArea = parseNumberParam(searchParams.get("maxArea"), "maxArea", {
      integer: true,
      min: 0,
    });
    const parkingSpots = parseNumberParam(searchParams.get("parkingSpots"), "parkingSpots", {
      integer: true,
      min: 0,
    });
    const propertyAgeYears = parseNumberParam(
      searchParams.get("propertyAgeYears"),
      "propertyAgeYears",
      { integer: true, min: 0 }
    );
    const page = parseNumberParam(searchParams.get("page"), "page", {
      integer: true,
      min: 1,
    });
    const limit = parseNumberParam(searchParams.get("limit"), "limit", {
      integer: true,
      min: 1,
      max: 50,
    });

    const firstError = [
      transactionType.error,
      propertyCategory.error,
      propertyType.error,
      furnishing.error,
      availability.error,
      facing.error,
      sort.error,
      minPrice.error,
      maxPrice.error,
      bedrooms.error,
      bathrooms.error,
      minArea.error,
      maxArea.error,
      parkingSpots.error,
      propertyAgeYears.error,
      page.error,
      limit.error,
    ].find(Boolean);

    if (firstError) {
      return NextResponse.json({ success: false, error: firstError }, { status: 400 });
    }

    if (
      minPrice.value !== undefined &&
      maxPrice.value !== undefined &&
      minPrice.value > maxPrice.value
    ) {
      return NextResponse.json(
        { success: false, error: "minPrice cannot be greater than maxPrice." },
        { status: 400 }
      );
    }

    if (
      minArea.value !== undefined &&
      maxArea.value !== undefined &&
      minArea.value > maxArea.value
    ) {
      return NextResponse.json(
        { success: false, error: "minArea cannot be greater than maxArea." },
        { status: 400 }
      );
    }

    const { items, pagination } = await searchPublicActiveListings(
      {
        q,
        city,
        cities,
        localities,
        tag,
        minPrice: minPrice.value,
        maxPrice: maxPrice.value,
        bedrooms: bedrooms.value,
        bedroomsList,
        bathrooms: bathrooms.value,
        minArea: minArea.value,
        maxArea: maxArea.value,
        transactionType: transactionType.value,
        propertyCategory: propertyCategory.value,
        propertyType: propertyType.value,
        propertyTypes,
        furnishing: furnishing.value,
        furnishings,
        availability: availability.value,
        availabilities,
        facing: facing.value,
        facings,
        parkingSpots: parkingSpots.value,
        propertyAgeYears: propertyAgeYears.value,
        propertyAgeRanges,
        sort: sort.value ?? "newest",
      },
      {
        page: page.value ?? 1,
        limit: limit.value ?? 10,
      }
    );

    const serialized = items.map((l) => ({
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
      pagination,
    });
  } catch (error) {
    console.error("GET /api/mobile/listings error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load listings." },
      { status: 500 }
    );
  }
}
