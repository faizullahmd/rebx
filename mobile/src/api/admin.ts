import { apiRequest } from "@/api/client";

export interface AdminSummaryPayload {
  counts: {
    listings: number;
    deals: number;
    users: number;
    pendingBlogs: number;
    pendingDevRequests: number;
  };
  pendingBlogs: Array<{
    id: string;
    title: string;
    slug: string;
    wordCount: number;
    status: string;
    createdAt: string;
  }>;
  pendingRequests: Array<{
    id: number;
    companyName: string;
    contactName: string;
    contactEmail: string;
    listingTitle: string;
    requestedBy: string;
    createdAt: string;
  }>;
  recentUsers: Array<{
    id: number;
    name: string;
    email: string;
    role: string;
    createdAt: string;
  }>;
}

export function fetchAdminSummary() {
  return apiRequest<AdminSummaryPayload>("/api/mobile/admin/summary");
}

export function respondDeveloperRequest(
  id: number,
  decision: "APPROVED" | "REJECTED",
  reason?: string
) {
  return apiRequest<{ id: number; status: string }>(
    `/api/mobile/admin/developer-requests/${id}`,
    {
      method: "POST",
      body: { decision, reason },
    }
  );
}
