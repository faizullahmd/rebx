import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockListingFindMany, mockListingCount } = vi.hoisted(() => ({
  mockListingFindMany: vi.fn(),
  mockListingCount: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    listing: {
      findMany: mockListingFindMany,
      count: mockListingCount,
    },
  },
}));

import { GET } from "@/app/api/mobile/listings/route";
import { GET as GET_SUGGESTIONS } from "@/app/api/mobile/listings/suggestions/route";
import {
  buildPublicListingOrderBy,
  buildPublicListingWhere,
  getLocationSuggestions,
  getPublicActiveListings,
  searchPublicActiveListings,
} from "@/lib/data/listings";

function makeListing(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    slug: "test-home",
    title: "Test Home",
    price: 5000000,
    priceDisplay: null,
    currency: "INR",
    priceOnRequest: false,
    addressLine: "123 Main Rd",
    city: "Hyderabad",
    state: "Telangana",
    country: "India",
    latitude: 17.4,
    longitude: 78.4,
    bedrooms: 3,
    bathrooms: 3,
    areaSqFt: 1800,
    transactionType: "FOR_SALE",
    propertyCategory: "RESIDENTIAL",
    propertyType: "APARTMENT",
    images: [{ url: "/uploads/test.jpg" }],
    tag: { name: "Featured" },
    ...overrides,
  };
}

function makeReq(query = "") {
  return new Request(`http://localhost:3000/api/mobile/listings${query ? `?${query}` : ""}`);
}

describe("Mobile Search Engine API (Phase 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListingCount.mockResolvedValue(1);
    mockListingFindMany.mockResolvedValue([makeListing()]);
  });

  it("works publicly without any Authorization header", async () => {
    const res = await GET(makeReq());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(Array.isArray(json.data)).toBe(true);
    expect(json.data).toHaveLength(1);
    expect(json.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
      hasMore: false,
    });
  });

  it("filters Buy (FOR_SALE) transactions", async () => {
    const res = await GET(makeReq("transactionType=FOR_SALE"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ transactionType: "FOR_SALE" }]),
        }),
      })
    );
  });

  it("filters Rent (FOR_RENT) transactions", async () => {
    const res = await GET(makeReq("transactionType=FOR_RENT"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ transactionType: "FOR_RENT" }]),
        }),
      })
    );
  });

  it("filters Commercial using propertyCategory (not propertyType)", async () => {
    const res = await GET(makeReq("propertyCategory=COMMERCIAL"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ propertyCategory: "COMMERCIAL" }]),
        }),
      })
    );
  });

  it("filters by propertyType", async () => {
    const res = await GET(makeReq("propertyType=VILLA"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ propertyType: "VILLA" }]),
        }),
      })
    );
  });

  it("filters by city", async () => {
    const res = await GET(makeReq("city=Hyderabad"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ city: { contains: "Hyderabad" } }]),
        }),
      })
    );
  });

  it("filters by price range", async () => {
    const res = await GET(makeReq("minPrice=2000000&maxPrice=8000000"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { price: { gte: 2000000, lte: 8000000 } },
          ]),
        }),
      })
    );
  });

  it("filters by BHK (bedrooms >= N)", async () => {
    const res = await GET(makeReq("bedrooms=3"));
    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ bedrooms: { gte: 3 } }]),
        }),
      })
    );
  });

  it("combines multiple search filters together", async () => {
    const res = await GET(
      makeReq(
        "transactionType=FOR_SALE&propertyCategory=RESIDENTIAL&propertyType=APARTMENT&city=Hyderabad&minPrice=1000000&maxPrice=9000000&bedrooms=2&bathrooms=2&minArea=1000&maxArea=3000&furnishing=SEMI_FURNISHED&availability=READY_TO_MOVE&facing=EAST&parkingSpots=1&propertyAgeYears=5&tag=Featured"
      )
    );
    expect(res.status).toBe(200);
    const call = mockListingFindMany.mock.calls[0][0];
    expect(call.where.status).toEqual({ in: ["ACTIVE", "UNDER_OFFER"] });
    expect(call.where.AND).toEqual(
      expect.arrayContaining([
        { transactionType: "FOR_SALE" },
        { propertyCategory: "RESIDENTIAL" },
        { propertyType: "APARTMENT" },
        { city: { contains: "Hyderabad" } },
        { price: { gte: 1000000, lte: 9000000 } },
        { bedrooms: { gte: 2 } },
        { bathrooms: { gte: 2 } },
        { areaSqFt: { gte: 1000, lte: 3000 } },
        { furnishing: "SEMI_FURNISHED" },
        { availability: "READY_TO_MOVE" },
        { facing: "EAST" },
        { parkingSpots: { gte: 1 } },
        { propertyAgeYears: { lte: 5 } },
        { tag: { is: { name: "Featured" } } },
      ])
    );
  });

  it("supports all 5 sort options using numeric DB fields", () => {
    expect(buildPublicListingOrderBy("newest")).toEqual([
      { createdAt: "desc" },
      { id: "desc" },
    ]);
    expect(buildPublicListingOrderBy("price_asc")).toEqual([
      { price: "asc" },
      { createdAt: "desc" },
    ]);
    expect(buildPublicListingOrderBy("price_desc")).toEqual([
      { price: "desc" },
      { createdAt: "desc" },
    ]);
    expect(buildPublicListingOrderBy("area_asc")).toEqual([
      { areaSqFt: "asc" },
      { createdAt: "desc" },
    ]);
    expect(buildPublicListingOrderBy("area_desc")).toEqual([
      { areaSqFt: "desc" },
      { createdAt: "desc" },
    ]);
  });

  it("places null prices after non-null prices when sorting price_asc", async () => {
    mockListingCount
      .mockResolvedValueOnce(1) // non-null count
      .mockResolvedValueOnce(1); // null count
    mockListingFindMany
      .mockResolvedValueOnce([makeListing({ id: 10, price: 3000000 })])
      .mockResolvedValueOnce([makeListing({ id: 11, price: null, priceOnRequest: true })]);

    const res = await searchPublicActiveListings(
      { sort: "price_asc" },
      { page: 1, limit: 2 }
    );

    expect(res.items.map((x) => x.id)).toEqual([10, 11]);
    expect(res.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 2,
      totalPages: 1,
      hasMore: false,
    });
  });

  it("paginates results and reports hasMore accurately", async () => {
    mockListingCount.mockResolvedValue(25);
    mockListingFindMany.mockResolvedValue([
      makeListing({ id: 11 }),
      makeListing({ id: 12 }),
    ]);

    const res = await GET(makeReq("page=2&limit=2"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 2, take: 2 })
    );
    expect(json.pagination).toEqual({
      page: 2,
      limit: 2,
      total: 25,
      totalPages: 13,
      hasMore: true,
    });
  });

  it("rejects invalid query parameters with 400", async () => {
    const cases = [
      "transactionType=INVALID",
      "propertyCategory=UNKNOWN",
      "propertyType=CASTLE",
      "furnishing=NONE",
      "availability=SOMEDAY",
      "facing=UP",
      "sort=random",
      "minPrice=-100",
      "maxPrice=abc",
      "minPrice=500&maxPrice=100",
      "minArea=2000&maxArea=500",
      "bedrooms=2.5",
      "page=0",
      "limit=100",
    ];

    for (const qs of cases) {
      const res = await GET(makeReq(qs));
      expect(res.status, `Expected 400 for ${qs}`).toBe(400);
    }
    expect(mockListingFindMany).not.toHaveBeenCalled();
  });

  it("handles empty results cleanly", async () => {
    mockListingCount.mockResolvedValue(0);
    mockListingFindMany.mockResolvedValue([]);

    const res = await GET(makeReq("city=NowhereCity"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.data).toEqual([]);
    expect(json.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 0,
      hasMore: false,
    });
  });

  it("preserves existing website getPublicActiveListings behavior", async () => {
    mockListingFindMany.mockResolvedValue([makeListing({ id: 99 })]);

    const items = await getPublicActiveListings({ city: "Hyderabad", bedrooms: 3 });

    expect(Array.isArray(items)).toBe(true);
    expect(items).toHaveLength(1);
    expect(mockListingFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: buildPublicListingWhere({ city: "Hyderabad", bedrooms: 3 }),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })
    );
  });

  it("supports multi-select cities, propertyTypes, and bedroomsList (Phase 2)", async () => {
    const res = await GET(
      makeReq("cities=Hyderabad,Austin&propertyTypes=APARTMENT,VILLA&bedroomsList=1,3,4%2B")
    );
    expect(res.status).toBe(200);
    const call = mockListingFindMany.mock.calls[0][0];
    expect(call.where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            { city: { contains: "Hyderabad" } },
            { city: { contains: "Austin" } },
          ],
        },
        { propertyType: { in: ["APARTMENT", "VILLA"] } },
        {
          OR: [
            { bedrooms: 1 },
            { bedrooms: 3 },
            { bedrooms: { gte: 4 } },
          ],
        },
      ])
    );
  });

  it("rejects invalid multi-select propertyTypes and bedroomsList values", async () => {
    const badType = await GET(makeReq("propertyTypes=APARTMENT,INVALID"));
    expect(badType.status).toBe(400);

    const badBhk = await GET(makeReq("bedroomsList=2,99"));
    expect(badBhk.status).toBe(400);
  });

  it("filters city-scoped localities, multiple localities, and deduplicates entries (Phase 3)", async () => {
    const res = await GET(
      makeReq("localities=Mokila::Hyderabad,Kokapet::Hyderabad,mokila::hyderabad")
    );
    expect(res.status).toBe(200);
    const call = mockListingFindMany.mock.calls[0][0];
    expect(call.where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            {
              AND: [
                { city: { contains: "Hyderabad" } },
                { addressLine: { contains: "Mokila" } },
              ],
            },
            {
              AND: [
                { city: { contains: "Hyderabad" } },
                { addressLine: { contains: "Kokapet" } },
              ],
            },
          ],
        },
      ])
    );
  });

  it("combines city, scoped locality, and budget filters accurately", async () => {
    const res = await GET(
      makeReq("cities=Austin&localities=Mokila::Hyderabad&minPrice=5000000&maxPrice=20000000")
    );
    expect(res.status).toBe(200);
    const call = mockListingFindMany.mock.calls[0][0];
    expect(call.where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            { city: { contains: "Austin" } },
            {
              AND: [
                { city: { contains: "Hyderabad" } },
                { addressLine: { contains: "Mokila" } },
              ],
            },
          ],
        },
        { price: { gte: 5000000, lte: 20000000 } },
      ])
    );
  });

  it("extracts real deduplicated city & locality suggestions and strips noise", async () => {
    mockListingFindMany.mockResolvedValueOnce([
      {
        city: "Hyderabad",
        addressLine: "F76V+P6, Tellapur, Hyderabad, Telangana 502034",
      },
      {
        city: "Hyderabad",
        addressLine: "Survey no. 86p, 91p, Mokila",
      },
      {
        city: "Hyderabad",
        addressLine: "Kondakal - Shankarpally Road, Mokila,",
      },
      {
        city: "Austin",
        addressLine: "100 Main Street",
      },
    ]);

    const res = await getLocationSuggestions("mok");
    expect(res.cities).toEqual([]);
    expect(res.localities).toEqual([
      {
        type: "locality",
        label: "Mokila, Hyderabad",
        locality: "Mokila",
        city: "Hyderabad",
        count: 2,
      },
    ]);
  });

  it("rejects overly long suggestions queries with 400", async () => {
    const longQ = "a".repeat(101);
    const res = await GET_SUGGESTIONS(
      new Request(`http://localhost:3000/api/mobile/listings/suggestions?q=${longQ}`)
    );
    expect(res.status).toBe(400);
  });

  it("supports separate 1 RK (0), multi-select furnishings, availabilities, facings, and age ranges (Phase 4)", async () => {
    const res = await GET(
      makeReq(
        "bedroomsList=0,2,4%2B&furnishings=FURNISHED,SEMI_FURNISHED&availabilities=READY_TO_MOVE,UNDER_CONSTRUCTION&facings=EAST,NORTH_EAST&propertyAgeRanges=new,5-10,15%2B"
      )
    );
    expect(res.status).toBe(200);
    const call = mockListingFindMany.mock.calls[0][0];
    expect(call.where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            { bedrooms: 0 },
            { bedrooms: 2 },
            { bedrooms: { gte: 4 } },
          ],
        },
        { furnishing: { in: ["FURNISHED", "SEMI_FURNISHED"] } },
        { availability: { in: ["READY_TO_MOVE", "UNDER_CONSTRUCTION"] } },
        { facing: { in: ["EAST", "NORTH_EAST"] } },
        {
          OR: [
            { propertyAgeYears: 0 },
            { propertyAgeYears: { gte: 5, lte: 10 } },
            { propertyAgeYears: { gte: 15 } },
          ],
        },
      ])
    );
  });

  it("rejects invalid Phase 4 multi-select residential filter values", async () => {
    const cases = [
      "furnishings=LUXURY",
      "availabilities=SOON",
      "facings=DIAGONAL",
      "propertyAgeRanges=old",
    ];
    for (const qs of cases) {
      const res = await GET(makeReq(qs));
      expect(res.status, `Expected 400 for ${qs}`).toBe(400);
    }
  });
});
