import { apiRequest } from "@/api/client";
import type { ListingDetail, ListingSummary } from "@/types";

export interface ListingQueryParams {
  q?: string;
  city?: string;
  minPrice?: string | number;
  maxPrice?: string | number;
  bedrooms?: string | number;
  transactionType?: string;
  propertyType?: string;
}

export function fetchListings(params?: ListingQueryParams) {
  const sp = new URLSearchParams();
  if (params?.q?.trim()) sp.set("q", params.q.trim());
  if (params?.city?.trim()) sp.set("city", params.city.trim());
  if (params?.minPrice) sp.set("minPrice", String(params.minPrice));
  if (params?.maxPrice) sp.set("maxPrice", String(params.maxPrice));
  if (params?.bedrooms) sp.set("bedrooms", String(params.bedrooms));
  if (params?.transactionType) sp.set("transactionType", params.transactionType);
  if (params?.propertyType) sp.set("propertyType", params.propertyType);
  const qs = sp.toString();
  return apiRequest<ListingSummary[]>(
    `/api/mobile/listings${qs ? `?${qs}` : ""}`,
    { auth: false }
  );
}

export function fetchListingById(id: string | number) {
  return apiRequest<ListingDetail>(`/api/mobile/listings/${id}`, {
    auth: false,
  });
}
