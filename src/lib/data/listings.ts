import "server-only";
import type {
  AvailabilityStatus,
  FacingDirection,
  FurnishingStatus,
  Prisma,
  PropertyCategory,
  PropertyType,
  TransactionType,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";

export function getListingsForAgent(agentId: number) {
  return prisma.listing.findMany({
    where: { agentId },
    include: { images: true, tag: true },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
}

export function getListingsForDeveloper(developerId: number) {
  return prisma.listing.findMany({
    where: { developerId },
    include: {
      images: true,
      tag: true,
      videos: { orderBy: { sortOrder: "asc" } },
      agent: { select: { name: true, email: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
}

export function getAllListingsAdmin() {
  return prisma.listing.findMany({
    include: {
      images: true,
      videos: { orderBy: { sortOrder: "asc" } },
      agent: { select: { name: true, email: true } },
      developer: { select: { name: true, email: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
}

export function getListingById(id: number) {
  return prisma.listing.findUnique({
    where: { id },
    include: {
      images: true,
      tag: true,
      videos: { orderBy: { sortOrder: "asc" } },
      video: true,
      agent: { select: { id: true, name: true, email: true } },
    },
  });
}

export type ListingSortOption =
  | "newest"
  | "price_asc"
  | "price_desc"
  | "area_asc"
  | "area_desc";

export const LISTING_SORT_OPTIONS: ListingSortOption[] = [
  "newest",
  "price_asc",
  "price_desc",
  "area_asc",
  "area_desc",
];

export type LocalityFilter = {
  locality: string;
  city?: string;
};

export type PropertyAgeRangeToken = "new" | "0-5" | "5-10" | "10-15" | "15+";

export type PublicListingFilters = {
  city?: string;
  cities?: string[];
  localities?: LocalityFilter[];
  minPrice?: number;
  maxPrice?: number;
  bedrooms?: number;
  bedroomsList?: string[];
  bathrooms?: number;
  minArea?: number;
  maxArea?: number;
  transactionType?: TransactionType;
  propertyCategory?: PropertyCategory;
  propertyType?: PropertyType;
  propertyTypes?: PropertyType[];
  furnishing?: FurnishingStatus;
  furnishings?: FurnishingStatus[];
  availability?: AvailabilityStatus;
  availabilities?: AvailabilityStatus[];
  facing?: FacingDirection;
  facings?: FacingDirection[];
  parkingSpots?: number;
  propertyAgeYears?: number;
  propertyAgeRanges?: PropertyAgeRangeToken[];
  q?: string;
  tag?: string;
  sort?: ListingSortOption;
};

export type PublicListingPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
};

export function buildPublicListingWhere(
  filters: PublicListingFilters = {}
): Prisma.ListingWhereInput {
  const andConditions: Prisma.ListingWhereInput[] = [];

  const hasCities = Boolean(filters.cities && filters.cities.length > 0);
  const hasLocalities = Boolean(filters.localities && filters.localities.length > 0);

  if (hasCities || hasLocalities) {
    const locationOrConditions: Prisma.ListingWhereInput[] = [];

    if (filters.cities) {
      for (const rawCity of filters.cities) {
        const c = rawCity.trim();
        if (c) {
          locationOrConditions.push({ city: { contains: c } });
        }
      }
    }

    if (filters.localities) {
      for (const loc of filters.localities) {
        const locality = loc.locality.trim();
        const parentCity = loc.city?.trim();
        if (!locality) continue;
        if (parentCity) {
          // Scope locality strictly inside its parent city so it never matches
          // an unrelated city with the same locality name.
          locationOrConditions.push({
            AND: [
              { city: { contains: parentCity } },
              { addressLine: { contains: locality } },
            ],
          });
        } else {
          locationOrConditions.push({ addressLine: { contains: locality } });
        }
      }
    }

    if (locationOrConditions.length > 0) {
      andConditions.push({ OR: locationOrConditions });
    }
  } else if (filters.city) {
    andConditions.push({ city: { contains: filters.city } });
  }

  if (filters.bedroomsList && filters.bedroomsList.length > 0) {
    const bhkConditions: Prisma.ListingWhereInput[] = [];
    for (const token of filters.bedroomsList) {
      if (token === "0") {
        // 1 RK represented as 0 bedrooms in the current schema
        bhkConditions.push({ bedrooms: 0 });
      } else if (token === "1") {
        bhkConditions.push({ bedrooms: 1 });
      } else if (token === "2") {
        bhkConditions.push({ bedrooms: 2 });
      } else if (token === "3") {
        bhkConditions.push({ bedrooms: 3 });
      } else if (token === "4") {
        bhkConditions.push({ bedrooms: 4 });
      } else if (token === "4+") {
        bhkConditions.push({ bedrooms: { gte: 4 } });
      }
    }
    if (bhkConditions.length > 0) {
      andConditions.push({ OR: bhkConditions });
    }
  } else if (filters.bedrooms !== undefined) {
    andConditions.push({ bedrooms: { gte: filters.bedrooms } });
  }
  if (filters.bathrooms !== undefined) {
    andConditions.push({ bathrooms: { gte: filters.bathrooms } });
  }
  if (filters.minArea !== undefined || filters.maxArea !== undefined) {
    andConditions.push({
      areaSqFt: {
        ...(filters.minArea !== undefined ? { gte: filters.minArea } : {}),
        ...(filters.maxArea !== undefined ? { lte: filters.maxArea } : {}),
      },
    });
  }
  if (filters.transactionType) {
    andConditions.push({ transactionType: filters.transactionType });
  }
  if (filters.propertyCategory) {
    andConditions.push({ propertyCategory: filters.propertyCategory });
  }
  if (filters.propertyTypes && filters.propertyTypes.length > 0) {
    andConditions.push({ propertyType: { in: filters.propertyTypes } });
  } else if (filters.propertyType) {
    andConditions.push({ propertyType: filters.propertyType });
  }
  if (filters.furnishings && filters.furnishings.length > 0) {
    andConditions.push({ furnishing: { in: filters.furnishings } });
  } else if (filters.furnishing) {
    andConditions.push({ furnishing: filters.furnishing });
  }
  if (filters.availabilities && filters.availabilities.length > 0) {
    andConditions.push({ availability: { in: filters.availabilities } });
  } else if (filters.availability) {
    andConditions.push({ availability: filters.availability });
  }
  if (filters.facings && filters.facings.length > 0) {
    andConditions.push({ facing: { in: filters.facings } });
  } else if (filters.facing) {
    andConditions.push({ facing: filters.facing });
  }
  if (filters.parkingSpots !== undefined) {
    andConditions.push({ parkingSpots: { gte: filters.parkingSpots } });
  }
  if (filters.propertyAgeRanges && filters.propertyAgeRanges.length > 0) {
    const ageConditions: Prisma.ListingWhereInput[] = [];
    for (const range of filters.propertyAgeRanges) {
      switch (range) {
        case "new":
          ageConditions.push({ propertyAgeYears: 0 });
          break;
        case "0-5":
          ageConditions.push({ propertyAgeYears: { gte: 0, lte: 5 } });
          break;
        case "5-10":
          ageConditions.push({ propertyAgeYears: { gte: 5, lte: 10 } });
          break;
        case "10-15":
          ageConditions.push({ propertyAgeYears: { gte: 10, lte: 15 } });
          break;
        case "15+":
          ageConditions.push({ propertyAgeYears: { gte: 15 } });
          break;
      }
    }
    if (ageConditions.length > 0) {
      andConditions.push({ OR: ageConditions });
    }
  } else if (filters.propertyAgeYears !== undefined) {
    andConditions.push({ propertyAgeYears: { lte: filters.propertyAgeYears } });
  }
  if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
    andConditions.push({
      price: {
        ...(filters.minPrice !== undefined ? { gte: filters.minPrice } : {}),
        ...(filters.maxPrice !== undefined ? { lte: filters.maxPrice } : {}),
      },
    });
  }
  if (filters.tag) {
    const trimmedTag = filters.tag.trim();
    if (trimmedTag) {
      andConditions.push({
        tag: { is: { name: trimmedTag } },
      });
    }
  }
  if (filters.q) {
    const trimmedQ = filters.q.trim();
    if (trimmedQ) {
      andConditions.push({
        OR: [
          { title: { contains: trimmedQ } },
          { city: { contains: trimmedQ } },
          { addressLine: { contains: trimmedQ } },
          { state: { contains: trimmedQ } },
          {
            developer: {
              is: {
                OR: [
                  { name: { contains: trimmedQ } },
                  { developerProfile: { is: { companyName: { contains: trimmedQ } } } },
                ],
              },
            },
          },
        ],
      });
    }
  }

  return {
    status: { in: ["ACTIVE", "UNDER_OFFER"] },
    ...(andConditions.length > 0 ? { AND: andConditions } : {}),
  };
}

export function buildPublicListingOrderBy(
  sort: ListingSortOption = "newest"
): Prisma.ListingOrderByWithRelationInput[] {
  switch (sort) {
    case "price_asc":
      return [{ price: "asc" }, { createdAt: "desc" }];
    case "price_desc":
      return [{ price: "desc" }, { createdAt: "desc" }];
    case "area_asc":
      return [{ areaSqFt: "asc" }, { createdAt: "desc" }];
    case "area_desc":
      return [{ areaSqFt: "desc" }, { createdAt: "desc" }];
    case "newest":
    default:
      return [{ createdAt: "desc" }, { id: "desc" }];
  }
}

/** Unpaged listing query for the website. */
export function getPublicActiveListings(filters: PublicListingFilters = {}) {
  return prisma.listing.findMany({
    // These come straight from the address bar, so a blank, 0 or non-number means "no filter".
    // The mobile API validates its input and treats 0 as a real value.
    where: buildPublicListingWhere({
      ...filters,
      minPrice: filters.minPrice || undefined,
      maxPrice: filters.maxPrice || undefined,
      bedrooms: filters.bedrooms || undefined,
    }),
    include: { images: true, tag: true, videos: { orderBy: { sortOrder: "asc" } }, video: true },
    orderBy: buildPublicListingOrderBy(filters.sort),
  });
}

export async function searchPublicActiveListings(
  filters: PublicListingFilters = {},
  options: { page?: number; limit?: number } = {}
) {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const limit = Math.min(50, Math.max(1, Math.floor(options.limit ?? 10)));
  const where = buildPublicListingWhere(filters);
  const sort = filters.sort ?? "newest";

  // MySQL sorts NULL values FIRST on ASC. For numeric ASC sorts, partition non-null
  // records before null records so "Price/Area Low to High" always puts unpriced
  // or missing-area listings consistently at the end across paginated pages.
  if (sort === "price_asc" || sort === "area_asc") {
    const field = sort === "price_asc" ? "price" : "areaSqFt";
    const nonNullWhere: Prisma.ListingWhereInput = {
      AND: [where, { [field]: { not: null } }],
    };
    const nullWhere: Prisma.ListingWhereInput = {
      AND: [where, { [field]: null }],
    };

    const [nonNullCount, nullCount] = await Promise.all([
      prisma.listing.count({ where: nonNullWhere }),
      prisma.listing.count({ where: nullWhere }),
    ]);

    const total = nonNullCount + nullCount;
    const offset = (page - 1) * limit;
    const include = {
      images: true,
      tag: true,
      videos: { orderBy: { sortOrder: "asc" } as const },
      video: true,
    };

    let items = [] as Awaited<ReturnType<typeof getPublicActiveListings>>;
    if (offset < nonNullCount) {
      const nonNullItems = await prisma.listing.findMany({
        where: nonNullWhere,
        include,
        orderBy: buildPublicListingOrderBy(sort),
        skip: offset,
        take: limit,
      });
      items = nonNullItems;

      const remaining = limit - nonNullItems.length;
      if (remaining > 0 && nullCount > 0) {
        const nullItems = await prisma.listing.findMany({
          where: nullWhere,
          include,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: 0,
          take: remaining,
        });
        items = [...nonNullItems, ...nullItems];
      }
    } else if (offset < total) {
      items = await prisma.listing.findMany({
        where: nullWhere,
        include,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: offset - nonNullCount,
        take: limit,
      });
    }

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasMore: offset + items.length < total,
      } satisfies PublicListingPagination,
    };
  }

  const skip = (page - 1) * limit;
  const [total, items] = await Promise.all([
    prisma.listing.count({ where }),
    prisma.listing.findMany({
      where,
      include: { images: true, tag: true, videos: { orderBy: { sortOrder: "asc" } }, video: true },
      orderBy: buildPublicListingOrderBy(sort),
      skip,
      take: limit,
    }),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMore: skip + items.length < total,
    } satisfies PublicListingPagination,
  };
}

export type LocationSuggestionItem = {
  type: "city" | "locality";
  label: string;
  city: string;
  locality?: string;
  count: number;
};

const NOISE_LOCALITY_PATTERNS = [
  /^\d+$/,
  /^survey\b/i,
  /^plot\b/i,
  /^sh\d+\b/i,
  /^nh\d+\b/i,
  /^[a-z0-9]{4}\+[a-z0-9]{2,}$/i, // Google Plus codes like F76V+P6
  /\bmain street\b/i,
  /\bsurvey no\b/i,
  /\b\d{5,6}\b/, // postal codes
  /\btelangana\b/i,
  /\btelengana\b/i,
  /\bindia\b/i,
  /\busa\b/i,
  /\btx\b/i,
];

function extractLocalityCandidates(addressLine: string, city: string): string[] {
  if (!addressLine || !addressLine.trim()) return [];
  const cityLower = city.trim().toLowerCase();
  const seen = new Set<string>();
  const results: string[] = [];

  for (const part of addressLine.split(",")) {
    const cleaned = part.trim().replace(/\s+/g, " ");
    if (cleaned.length < 3 || cleaned.length > 48) continue;
    const lower = cleaned.toLowerCase();
    if (lower === cityLower || lower === `east ${cityLower}` || lower === `west ${cityLower}`) {
      continue;
    }
    if (NOISE_LOCALITY_PATTERNS.some((re) => re.test(cleaned))) continue;
    if (/^\d/.test(cleaned)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    results.push(cleaned);
  }

  return results;
}

export async function getLocationSuggestions(q?: string, limit = 15): Promise<{
  cities: LocationSuggestionItem[];
  localities: LocationSuggestionItem[];
}> {
  const safeLimit = Math.min(30, Math.max(1, limit));
  const queryLower = q?.trim().toLowerCase() ?? "";

  const rows = await prisma.listing.findMany({
    where: {
      status: { in: ["ACTIVE", "UNDER_OFFER"] },
      city: { not: "" },
    },
    select: {
      city: true,
      addressLine: true,
    },
  });

  const cityCounts = new Map<string, { city: string; count: number }>();
  const localityCounts = new Map<
    string,
    { locality: string; city: string; count: number }
  >();

  for (const row of rows) {
    const city = row.city.trim();
    if (!city) continue;
    const cityKey = city.toLowerCase();
    const existingCity = cityCounts.get(cityKey);
    if (existingCity) {
      existingCity.count += 1;
    } else {
      cityCounts.set(cityKey, { city, count: 1 });
    }

    const candidates = extractLocalityCandidates(row.addressLine, city);
    for (const loc of candidates) {
      const locKey = `${loc.toLowerCase()}::${cityKey}`;
      const existingLoc = localityCounts.get(locKey);
      if (existingLoc) {
        existingLoc.count += 1;
      } else {
        localityCounts.set(locKey, { locality: loc, city, count: 1 });
      }
    }
  }

  const cities: LocationSuggestionItem[] = Array.from(cityCounts.values())
    .filter((item) => !queryLower || item.city.toLowerCase().includes(queryLower))
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city))
    .slice(0, safeLimit)
    .map((item) => ({
      type: "city",
      label: item.city,
      city: item.city,
      count: item.count,
    }));

  const localities: LocationSuggestionItem[] = Array.from(localityCounts.values())
    .filter(
      (item) =>
        !queryLower ||
        item.locality.toLowerCase().includes(queryLower) ||
        item.city.toLowerCase().includes(queryLower)
    )
    .sort((a, b) => b.count - a.count || a.locality.localeCompare(b.locality))
    .slice(0, safeLimit)
    .map((item) => ({
      type: "locality",
      label: `${item.locality}, ${item.city}`,
      locality: item.locality,
      city: item.city,
      count: item.count,
    }));

  return { cities, localities };
}

export async function getAvailableSearchCities(q?: string, limit = 12) {
  const trimmed = q?.trim();
  const rows = await prisma.listing.groupBy({
    by: ["city"],
    where: {
      status: { in: ["ACTIVE", "UNDER_OFFER"] },
      city: trimmed ? { contains: trimmed } : { not: "" },
    },
    _count: { id: true },
    orderBy: { _count: { id: "desc" } },
    take: Math.min(30, Math.max(1, limit)),
  });

  return rows
    .filter((r) => Boolean(r.city && r.city.trim()))
    .map((r) => ({ city: r.city.trim(), count: r._count.id }));
}

export type PopularChipItem = {
  id: string;
  label: string;
  type: "tag" | "type" | "city";
  paramKey: string;
  paramValue: string;
  tagColor?: string;
  count: number;
};

export async function getPopularChipsData(): Promise<PopularChipItem[]> {
  const [defaultTags, apartmentCount, villaCount, topCities] = await Promise.all([
    prisma.tag.findMany({
      where: {
        isDefault: true,
        name: { in: ["New", "Featured", "Few Units Left"] },
      },
      include: {
        _count: {
          select: {
            listings: {
              where: { status: { in: ["ACTIVE", "UNDER_OFFER"] } },
            },
          },
        },
      },
    }),
    prisma.listing.count({
      where: { status: { in: ["ACTIVE", "UNDER_OFFER"] }, propertyType: "APARTMENT" },
    }),
    prisma.listing.count({
      where: { status: { in: ["ACTIVE", "UNDER_OFFER"] }, propertyType: "VILLA" },
    }),
    prisma.listing.groupBy({
      by: ["city"],
      where: {
        status: { in: ["ACTIVE", "UNDER_OFFER"] },
        city: { not: "" },
      },
      _count: { id: true },
      orderBy: { _count: { id: "desc" } },
      take: 1,
    }),
  ]);

  const chips: PopularChipItem[] = [];

  // 1. Tags in strict order: New, Featured, Few Units Left
  const tagOrder = ["New", "Featured", "Few Units Left"];
  for (const name of tagOrder) {
    const found = defaultTags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    const count = found?._count.listings || 0;
    if (count > 0 && found) {
      chips.push({
        id: `tag-${found.name}`,
        label: found.name,
        type: "tag",
        paramKey: "tag",
        paramValue: found.name,
        tagColor: found.color,
        count,
      });
    }
  }

  // 2. Types: Apartments, Villas
  if (apartmentCount > 0) {
    chips.push({
      id: "type-apartment",
      label: "Apartments",
      type: "type",
      paramKey: "propertyType",
      paramValue: "APARTMENT",
      count: apartmentCount,
    });
  }
  if (villaCount > 0) {
    chips.push({
      id: "type-villa",
      label: "Villas",
      type: "type",
      paramKey: "propertyType",
      paramValue: "VILLA",
      count: villaCount,
    });
  }

  // 3. Location: the city with the most active listings
  if (topCities.length > 0 && topCities[0]._count.id > 0 && topCities[0].city) {
    chips.push({
      id: `city-${topCities[0].city}`,
      label: topCities[0].city,
      type: "city",
      paramKey: "city",
      paramValue: topCities[0].city,
      count: topCities[0]._count.id,
    });
  }

  return chips;
}

export function getRecentActiveListings(limit = 6) {
  return prisma.listing.findMany({
    where: { status: { in: ["ACTIVE", "UNDER_OFFER"] } },
    include: { images: true, tag: true, videos: { orderBy: { sortOrder: "asc" } }, video: true },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

export function getListingBySlug(slug: string) {
  return prisma.listing.findUnique({
    where: { slug },
    include: {
      images: true,
      tag: true,
      videos: { orderBy: { sortOrder: "asc" } },
      video: true,
      agent: {
        select: {
          id: true,
          name: true,
          email: true,
          username: true,
          agentProfile: { select: { phone: true, agencyName: true } },
        },
      },
    },
  });
}

export function getDevelopers() {
  return prisma.user.findMany({
    where: { role: "DEVELOPER" },
    select: { id: true, name: true, developerProfile: { select: { companyName: true } } },
  });
}

export type VideoGalleryFilters = {
  search?: string;
  propertyType?: PropertyType;
  transactionType?: TransactionType;
  sort?: "newest" | "price_asc" | "price_desc";
  page?: number;
  limit?: number;
};

export async function getVideoGalleryListings(filters: VideoGalleryFilters = {}) {
  const page = Math.max(1, Number(filters.page) || 1);
  const limit = Math.max(1, Number(filters.limit) || 12);
  const skip = (page - 1) * limit;

  const search = filters.search?.trim();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const conditions: any[] = [];

  if (filters.transactionType) {
    conditions.push({
      listings: {
        some: {
          status: "ACTIVE",
          transactionType: filters.transactionType,
        },
      },
    });
  }

  if (filters.propertyType) {
    conditions.push({
      listings: {
        some: {
          status: "ACTIVE",
          propertyType: filters.propertyType,
        },
      },
    });
  }

  if (search) {
    conditions.push({
      OR: [
        { title: { contains: search } },
        {
          listings: {
            some: {
              status: "ACTIVE",
              OR: [
                { title: { contains: search } },
                { city: { contains: search } },
                { state: { contains: search } },
                { addressLine: { contains: search } },
              ],
            },
          },
        },
      ],
    });
  }

  if (conditions.length > 0) {
    where.AND = conditions;
  }

  const [videos, totalCount] = await Promise.all([
    prisma.video.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      include: {
        listings: {
          where: { status: "ACTIVE" },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            images: { take: 1 },
          },
        },
      },
    }),
    prisma.video.count({ where }),
  ]);

  const resolvedVideos = await Promise.all(
    videos.map(async (v) => {
      if (v.listings && v.listings.length > 0) {
        return v;
      }

      const fallbackListing = await prisma.listing.findFirst({
        where: {
          status: "ACTIVE",
          OR: [
            { videoUrl: v.url },
            { videos: { some: { url: v.url } } },
            ...(v.videoId
              ? [
                  { videoUrl: { contains: v.videoId } },
                  { videos: { some: { url: { contains: v.videoId } } } },
                ]
              : []),
          ],
        },
        orderBy: { createdAt: "desc" },
        include: {
          images: { take: 1 },
        },
      });

      if (fallbackListing) {
        return {
          ...v,
          listings: [fallbackListing],
        };
      }

      return v;
    })
  );

  return {
    videos: resolvedVideos,
    totalCount,
    totalPages: Math.max(1, Math.ceil(totalCount / limit)),
    currentPage: page,
    limit,
  };
}

export async function hasActivePropertyVideos(): Promise<boolean> {
  const count = await prisma.video.count();
  return count > 0;
}
