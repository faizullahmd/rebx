import { apiRequest, apiRequestWithMeta } from "@/api/client";
import type {
  ListingDetail,
  ListingSortOption,
  ListingSummary,
  PaginationMeta,
} from "@/types";

export interface LocalitySelection {
  locality: string;
  city?: string;
}

export interface ListingQueryParams {
  q?: string;
  city?: string;
  cities?: string[];
  localities?: LocalitySelection[];
  tag?: string;
  minPrice?: string | number;
  maxPrice?: string | number;
  bedrooms?: string | number;
  bedroomsList?: string[];
  bathrooms?: string | number;
  minArea?: string | number;
  maxArea?: string | number;
  transactionType?: string;
  propertyCategory?: string;
  propertyType?: string;
  propertyTypes?: string[];
  furnishing?: string;
  furnishings?: string[];
  availability?: string;
  availabilities?: string[];
  facing?: string;
  facings?: string[];
  parkingSpots?: string | number;
  propertyAgeYears?: string | number;
  propertyAgeRanges?: string[];
  sort?: ListingSortOption;
  page?: number;
  limit?: number;
}

export interface LocationSuggestion {
  type: "city" | "locality";
  label: string;
  city: string;
  locality?: string;
  count: number;
}

export interface LocationSuggestionsResponse {
  cities: LocationSuggestion[];
  localities: LocationSuggestion[];
}

export interface CitySuggestion {
  city: string;
  count: number;
}

export interface PaginatedListingsResponse {
  items: ListingSummary[];
  pagination: PaginationMeta;
}

function appendStringParam(sp: URLSearchParams, key: string, value: string | undefined) {
  const trimmed = value?.trim();
  if (trimmed) {
    sp.set(key, trimmed);
  }
}

function appendNumericParam(
  sp: URLSearchParams,
  key: string,
  value: string | number | undefined
) {
  if (value === undefined || value === null) return;
  const str = String(value).trim();
  if (!str) return;
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) return;
  sp.set(key, str);
}

function buildListingsQueryString(params?: ListingQueryParams): string {
  const sp = new URLSearchParams();
  if (!params) return "";

  appendStringParam(sp, "q", params.q);
  if (params.cities && params.cities.length > 0) {
    const cleaned = params.cities.map((c) => c.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("cities", cleaned.join(","));
  } else {
    appendStringParam(sp, "city", params.city);
  }
  if (params.localities && params.localities.length > 0) {
    const encoded = params.localities
      .filter((l) => l.locality.trim().length > 0)
      .map((l) =>
        l.city?.trim() ? `${l.locality.trim()}::${l.city.trim()}` : l.locality.trim()
      );
    if (encoded.length > 0) sp.set("localities", encoded.join(","));
  }
  appendStringParam(sp, "tag", params.tag);
  appendNumericParam(sp, "minPrice", params.minPrice);
  appendNumericParam(sp, "maxPrice", params.maxPrice);
  if (params.bedroomsList && params.bedroomsList.length > 0) {
    const cleaned = params.bedroomsList.map((b) => b.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("bedroomsList", cleaned.join(","));
  } else {
    appendNumericParam(sp, "bedrooms", params.bedrooms);
  }
  appendNumericParam(sp, "bathrooms", params.bathrooms);
  appendNumericParam(sp, "minArea", params.minArea);
  appendNumericParam(sp, "maxArea", params.maxArea);
  appendStringParam(sp, "transactionType", params.transactionType);
  appendStringParam(sp, "propertyCategory", params.propertyCategory);
  if (params.propertyTypes && params.propertyTypes.length > 0) {
    const cleaned = params.propertyTypes.map((p) => p.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("propertyTypes", cleaned.join(","));
  } else {
    appendStringParam(sp, "propertyType", params.propertyType);
  }
  if (params.furnishings && params.furnishings.length > 0) {
    const cleaned = params.furnishings.map((v) => v.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("furnishings", cleaned.join(","));
  } else {
    appendStringParam(sp, "furnishing", params.furnishing);
  }
  if (params.availabilities && params.availabilities.length > 0) {
    const cleaned = params.availabilities.map((v) => v.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("availabilities", cleaned.join(","));
  } else {
    appendStringParam(sp, "availability", params.availability);
  }
  if (params.facings && params.facings.length > 0) {
    const cleaned = params.facings.map((v) => v.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("facings", cleaned.join(","));
  } else {
    appendStringParam(sp, "facing", params.facing);
  }
  appendNumericParam(sp, "parkingSpots", params.parkingSpots);
  if (params.propertyAgeRanges && params.propertyAgeRanges.length > 0) {
    const cleaned = params.propertyAgeRanges.map((v) => v.trim()).filter(Boolean);
    if (cleaned.length > 0) sp.set("propertyAgeRanges", cleaned.join(","));
  } else {
    appendNumericParam(sp, "propertyAgeYears", params.propertyAgeYears);
  }
  appendStringParam(sp, "sort", params.sort);

  if (params.page !== undefined && Number.isInteger(params.page) && params.page >= 1) {
    sp.set("page", String(params.page));
  }
  if (
    params.limit !== undefined &&
    Number.isInteger(params.limit) &&
    params.limit >= 1 &&
    params.limit <= 50
  ) {
    sp.set("limit", String(params.limit));
  }

  return sp.toString();
}

export async function fetchListingsPage(
  params?: ListingQueryParams,
  options?: { signal?: AbortSignal }
): Promise<PaginatedListingsResponse> {
  const qs = buildListingsQueryString(params);
  const res = await apiRequestWithMeta<ListingSummary[]>(
    `/api/mobile/listings${qs ? `?${qs}` : ""}`,
    { auth: false, signal: options?.signal }
  );

  const items = Array.isArray(res.data) ? res.data : [];
  const pagination: PaginationMeta = res.pagination ?? {
    page: params?.page ?? 1,
    limit: params?.limit ?? (items.length || 10),
    total: items.length,
    totalPages: items.length > 0 ? 1 : 0,
    hasMore: false,
  };

  return { items, pagination };
}

export function fetchListings(params?: ListingQueryParams) {
  const qs = buildListingsQueryString(params);
  return apiRequest<ListingSummary[]>(
    `/api/mobile/listings${qs ? `?${qs}` : ""}`,
    { auth: false }
  );
}

export function fetchListingById(id: string | number) {
  // Sends the token when there is one, so owners can open their unpublished listings.
  return apiRequest<ListingDetail>(`/api/mobile/listings/${id}`);
}

export async function fetchLocationSuggestions(
  q?: string,
  options?: { signal?: AbortSignal }
): Promise<LocationSuggestionsResponse> {
  const sp = new URLSearchParams();
  if (q?.trim()) sp.set("q", q.trim());
  const qs = sp.toString();
  const data = await apiRequest<LocationSuggestionsResponse>(
    `/api/mobile/listings/suggestions${qs ? `?${qs}` : ""}`,
    { auth: false, signal: options?.signal }
  );
  return {
    cities: Array.isArray(data?.cities) ? data.cities : [],
    localities: Array.isArray(data?.localities) ? data.localities : [],
  };
}

export async function fetchCitySuggestions(
  q?: string,
  options?: { signal?: AbortSignal }
): Promise<CitySuggestion[]> {
  const { cities } = await fetchLocationSuggestions(q, options);
  return cities.map((c) => ({ city: c.city, count: c.count }));
}
