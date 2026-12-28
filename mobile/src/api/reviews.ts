import { apiRequest } from "@/api/client";
import type { ReviewItem } from "@/types";

export function fetchListingReviews(listingId: string | number) {
  return apiRequest<ReviewItem[]>(`/api/mobile/listings/${listingId}/reviews`, {
    auth: false,
  });
}

export function submitListingReview(
  listingId: string | number,
  payload: { rating: number; comment: string }
) {
  return apiRequest<ReviewItem>(`/api/mobile/listings/${listingId}/reviews`, {
    method: "POST",
    body: payload,
  });
}
