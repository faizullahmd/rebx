import { apiRequest } from "@/api/client";
import type { ShortlistItem } from "@/types";

export function fetchShortlist() {
  return apiRequest<ShortlistItem[]>("/api/mobile/shortlist");
}

export function toggleShortlist(listingId: number) {
  return apiRequest<{ saved: boolean; listingId: number }>(
    "/api/mobile/shortlist",
    {
      method: "POST",
      body: { listingId },
    }
  );
}

export function updateShortlistNotes(listingId: number, notes: string) {
  return apiRequest<{ listingId: number; notes: string | null }>(
    `/api/mobile/shortlist/${listingId}`,
    {
      method: "PATCH",
      body: { notes },
    }
  );
}
