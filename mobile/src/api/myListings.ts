import { apiRequest } from "@/api/client";
import type { MyListingDetail, MyListingSummary } from "@/types";

export interface UpsertListingPayload {
  title: string;
  description: string;
  price?: string | number | null;
  addressLine: string;
  city: string;
  state?: string;
  bedrooms?: string | number | null;
  bathrooms?: string | number | null;
  areaSqFt?: string | number | null;
  status: "DRAFT" | "ACTIVE" | "UNDER_OFFER" | "SOLD";
  transactionType: string;
  propertyCategory: string;
  propertyType: string;
  imageUrls: string[];
}

export function fetchMyListings() {
  return apiRequest<MyListingSummary[]>("/api/mobile/my-listings");
}

export function fetchMyListingById(id: string | number) {
  return apiRequest<MyListingDetail>(`/api/mobile/my-listings/${id}`);
}

export function createMyListing(payload: UpsertListingPayload) {
  return apiRequest<{ id: number; slug: string; title: string; status: string }>(
    "/api/mobile/my-listings",
    { method: "POST", body: payload }
  );
}

export function updateMyListing(
  id: string | number,
  payload: Partial<UpsertListingPayload>
) {
  return apiRequest<{ id: number; title: string; status: string }>(
    `/api/mobile/my-listings/${id}`,
    { method: "PATCH", body: payload }
  );
}

export function deleteMyListing(id: string | number) {
  return apiRequest<{ deleted: boolean; id: number }>(
    `/api/mobile/my-listings/${id}`,
    { method: "DELETE" }
  );
}

export function addListingVideo(
  listingId: string | number,
  payload: { url: string; title?: string }
) {
  return apiRequest<{ id: number; url: string; title: string | null }>(
    `/api/mobile/my-listings/${listingId}/videos`,
    { method: "POST", body: payload }
  );
}

export function removeListingVideo(
  listingId: string | number,
  videoId: number
) {
  return apiRequest<{ deleted: boolean; videoId: number }>(
    `/api/mobile/my-listings/${listingId}/videos`,
    { method: "DELETE", body: { videoId } }
  );
}

export async function uploadMobileImage(asset: {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  base64?: string | null;
}): Promise<string> {
  if (!asset.base64) {
    throw new Error("Could not read image data. Please try picking another photo.");
  }

  const data = await apiRequest<{ url: string }>("/api/mobile/upload-image", {
    method: "POST",
    body: {
      filename: asset.fileName || `photo-${Date.now()}.jpg`,
      mimeType: asset.mimeType || "image/jpeg",
      base64: asset.base64,
    },
  });
  return data.url;
}
