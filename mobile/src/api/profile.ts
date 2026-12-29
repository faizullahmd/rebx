import { apiRequest } from "@/api/client";
import type { FullProfile } from "@/types";

export function fetchMyProfile() {
  return apiRequest<FullProfile>("/api/mobile/profile");
}

export function updateMyProfile(payload: {
  name: string;
  username?: string;
  phone?: string;
  agencyName?: string;
  licenseNo?: string;
  bio?: string;
  whatsappOptIn?: boolean;
  companyName?: string;
  website?: string;
}) {
  return apiRequest<{
    id: number;
    name: string;
    email: string;
    username: string | null;
    role: string;
  }>("/api/mobile/profile", {
    method: "PATCH",
    body: payload,
  });
}

export function changeMyPassword(currentPassword: string, newPassword: string) {
  return apiRequest<{ message: string }>("/api/mobile/profile/password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
}
