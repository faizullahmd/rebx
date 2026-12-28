import { apiRequest } from "@/api/client";

export interface DashboardStat {
  label: string;
  value: string;
}

export function fetchDashboardSummary() {
  return apiRequest<{ stats: DashboardStat[] }>("/api/mobile/dashboard");
}
