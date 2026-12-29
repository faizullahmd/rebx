import { apiRequest } from "@/api/client";
import type { DealDetail, DealMessageItem, DealSummary } from "@/types";

export function fetchDeals() {
  return apiRequest<DealSummary[]>("/api/mobile/deals");
}

export function createInquiry(params: {
  listingId: number;
  message?: string;
  contactPhone?: string;
}) {
  return apiRequest<{ id: number; existing: boolean }>("/api/mobile/deals", {
    method: "POST",
    body: params,
  });
}

export function fetchDealDetail(id: string | number) {
  return apiRequest<DealDetail>(`/api/mobile/deals/${id}`);
}

export function updateDealStage(dealId: string | number, stage: string) {
  return apiRequest<{ stage: string; eventMessage: DealMessageItem }>(
    `/api/mobile/deals/${dealId}`,
    {
      method: "PATCH",
      body: { stage },
    }
  );
}

export function sendDealMessage(dealId: string | number, text: string) {
  return apiRequest<DealMessageItem>(`/api/mobile/deals/${dealId}/messages`, {
    method: "POST",
    body: { text },
  });
}

export function sendDealOffer(
  dealId: string | number,
  amount: number,
  text?: string
) {
  return apiRequest<DealMessageItem>(`/api/mobile/deals/${dealId}/messages`, {
    method: "POST",
    body: { type: "OFFER", amount, text },
  });
}

export function respondToOffer(
  dealId: string | number,
  messageId: number,
  decision: "ACCEPTED" | "REJECTED"
) {
  return apiRequest<{
    messageId: number;
    offerStatus: string;
    nextStage: string;
  }>(`/api/mobile/deals/${dealId}/offers`, {
    method: "PATCH",
    body: { messageId, decision },
  });
}
