export type SocialPlatform = "INSTAGRAM" | "FACEBOOK" | "YOUTUBE" | "X";
export type SocialConnectionStatus =
  | "CONNECTED"
  | "DISCONNECTED"
  | "EXPIRED"
  | "REVOKED";

export interface SafeSocialMediaAccount {
  id: string;
  platform: SocialPlatform;
  status: SocialConnectionStatus;
  connectedByAdminId: number;
  connectedByAdminName: string | null;
  connectedByAdminEmail: string | null;
  isOwner: boolean;
  platformAccountId: string | null;
  platformAccountName: string | null;
  platformAccountHandle: string | null;
  tokenExpiresAt: Date | null;
  scopes: string[];
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlatformConfig {
  platform: SocialPlatform;
  displayName: string;
  brandName: string;
  description: string;
  brandColor: string;
  icon: "instagram" | "facebook" | "youtube" | "x";
}

export const OFFICIAL_PLATFORM_CONFIGS: Record<SocialPlatform, PlatformConfig> = {
  INSTAGRAM: {
    platform: "INSTAGRAM",
    displayName: "Instagram",
    brandName: "Official REBX Instagram",
    description:
      "Connect the official REBX Instagram Professional account for sharing reels and real estate videos.",
    brandColor: "#E1306C",
    icon: "instagram",
  },
  FACEBOOK: {
    platform: "FACEBOOK",
    displayName: "Facebook",
    brandName: "Official REBX Facebook Page",
    description:
      "Connect the official REBX Facebook Business Page for publishing real estate video updates and posts.",
    brandColor: "#1877F2",
    icon: "facebook",
  },
  YOUTUBE: {
    platform: "YOUTUBE",
    displayName: "YouTube",
    brandName: "Official REBX YouTube Channel",
    description:
      "Connect the official REBX YouTube Channel to publish property tours, Shorts, and real estate showcases.",
    brandColor: "#FF0000",
    icon: "youtube",
  },
  X: {
    platform: "X",
    displayName: "X (Twitter)",
    brandName: "Official REBX X Account",
    description:
      "Connect the official REBX X / Twitter account to broadcast quick property highlights and market insights.",
    brandColor: "#000000",
    icon: "x",
  },
};
