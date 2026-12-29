import { apiRequest } from "@/api/client";
import type { SiteVisitItem } from "@/types";

export function fetchSiteVisits() {
  return apiRequest<SiteVisitItem[]>("/api/mobile/site-visits");
}

export function scheduleSiteVisit(params: {
  dealId: number;
  date: string;
  timeSlot: string;
  visitType?: "IN_PERSON" | "VIRTUAL";
  notes?: string;
}) {
  return apiRequest<{ id: number; date: string; timeSlot: string; status: string }>(
    "/api/mobile/site-visits",
    {
      method: "POST",
      body: params,
    }
  );
}

export function updateSiteVisitStatus(
  visitId: number,
  status: "CONFIRMED" | "CANCELLED"
) {
  return apiRequest<{ id: number; status: string }>(
    `/api/mobile/site-visits/${visitId}`,
    {
      method: "PATCH",
      body: { status },
    }
  );
}
