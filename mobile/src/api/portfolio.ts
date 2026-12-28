import { apiRequest } from "@/api/client";
import type { PortfolioPayload } from "@/types";

export function fetchPortfolio(username: string) {
  return apiRequest<PortfolioPayload>(
    `/api/mobile/portfolio/${encodeURIComponent(username)}`,
    { auth: false }
  );
}
