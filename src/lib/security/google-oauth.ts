import "server-only";

import { prisma } from "@/lib/prisma";
import { encryptToken } from "@/lib/security/encryption";
import type { SocialMediaAccount } from "@prisma/client";

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  youtubeRedirectUri: string;
}

export interface YouTubeChannelInfo {
  channelId: string;
  title: string;
  customUrl?: string | null;
  description?: string | null;
  thumbnailUrl?: string | null;
}

export interface YouTubeTokenExchangeResult {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scope?: string;
  tokenType?: string;
}

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
].join(" ");

/**
 * Retrieves Google OAuth configuration from environment variables.
 */
export function getGoogleConfig(): GoogleConfig {
  const baseUrl =
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";

  return {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    youtubeRedirectUri:
      process.env.GOOGLE_YOUTUBE_REDIRECT_URI ||
      `${baseUrl}/api/admin/social/youtube/callback`,
  };
}

/**
 * Checks whether Google OAuth developer credentials are fully configured.
 */
export function isGoogleConfigured(): boolean {
  const config = getGoogleConfig();
  return Boolean(config.clientId && config.clientSecret);
}

/**
 * Asserts that Google credentials are configured, throwing an informative error otherwise.
 */
export function assertGoogleConfigured(): GoogleConfig {
  const config = getGoogleConfig();
  if (!config.clientId || !config.clientSecret) {
    throw new Error(
      "Google OAuth credentials not configured. Please set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your environment."
    );
  }
  return config;
}

/**
 * Builds the official Google authorization URL for YouTube access.
 * Uses access_type=offline and prompt=consent to ensure a refresh token is provided.
 */
export function buildYouTubeAuthUrl(state: string, promptConsent = true): string {
  const config = assertGoogleConfigured();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.youtubeRedirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", YOUTUBE_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", state);

  if (promptConsent) {
    url.searchParams.set("prompt", "consent");
  }

  return url.toString();
}

/**
 * Exchanges a Google authorization code for access and refresh tokens.
 */
export async function exchangeYouTubeCode(
  code: string,
  redirectUri?: string
): Promise<YouTubeTokenExchangeResult> {
  const config = assertGoogleConfigured();
  const targetRedirect = redirectUri || config.youtubeRedirectUri;

  const bodyParams = new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: targetRedirect,
    grant_type: "authorization_code",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: bodyParams.toString(),
  });

  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error_description ||
        data.error ||
        "Failed to exchange Google authorization code for YouTube tokens."
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresInSeconds: Number(data.expires_in) || 3600,
    scope: data.scope,
    tokenType: data.token_type,
  };
}

/**
 * Retrieves the authorized YouTube channel details using YouTube Data API v3.
 * Throws if the Google account does not own or manage a YouTube channel.
 */
export async function getYouTubeChannelDetails(
  accessToken: string
): Promise<YouTubeChannelInfo> {
  const url = new URL("https://www.googleapis.com/youtube/v3/channels");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("mine", "true");

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const data = await res.json();

  if (!res.ok || data.error) {
    const errorMsg =
      data.error?.message || "Failed to retrieve YouTube channel details from Google.";
    throw new Error(errorMsg);
  }

  const items: any[] = data.items || [];
  if (items.length === 0) {
    throw new Error(
      "No YouTube channel found for this Google account. Please create or verify your official REBX YouTube channel first."
    );
  }

  const channel = items[0];
  const snippet = channel.snippet || {};

  return {
    channelId: String(channel.id),
    title: snippet.title || "REBX Official Channel",
    customUrl: snippet.customUrl || null,
    description: snippet.description || null,
    thumbnailUrl:
      snippet.thumbnails?.medium?.url ||
      snippet.thumbnails?.default?.url ||
      null,
  };
}

/**
 * Saves or updates a verified YouTube connection in the database.
 * IMPORTANT: Preserves existing encryptedRefreshToken if Google omits a new refresh token on reconnection.
 */
export async function saveYouTubeConnection({
  adminId,
  channelInfo,
  accessToken,
  refreshToken,
  expiresInSeconds,
  scope,
}: {
  adminId: number;
  channelInfo: YouTubeChannelInfo;
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scope?: string;
}): Promise<SocialMediaAccount> {
  const encryptedAccessToken = encryptToken(accessToken);
  const tokenExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

  // Check if an existing connection exists for this admin and platform to preserve refresh token
  const existingAccount = await prisma.socialMediaAccount.findUnique({
    where: {
      connectedByAdminId_platform: {
        connectedByAdminId: adminId,
        platform: "YOUTUBE",
      },
    },
  });

  let encryptedRefreshToken: string | null = null;
  if (refreshToken) {
    encryptedRefreshToken = encryptToken(refreshToken);
  } else if (existingAccount?.encryptedRefreshToken) {
    // Preserve existing refresh token when Google does not return a new one
    encryptedRefreshToken = existingAccount.encryptedRefreshToken;
  }

  const handle = channelInfo.customUrl
    ? (channelInfo.customUrl.startsWith("@") ? channelInfo.customUrl : `@${channelInfo.customUrl}`)
    : channelInfo.channelId;

  return prisma.socialMediaAccount.upsert({
    where: {
      connectedByAdminId_platform: {
        connectedByAdminId: adminId,
        platform: "YOUTUBE",
      },
    },
    create: {
      platform: "YOUTUBE",
      status: "CONNECTED",
      connectedByAdminId: adminId,
      platformAccountId: channelInfo.channelId,
      platformAccountName: channelInfo.title,
      platformAccountHandle: handle,
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiresAt,
      scopes: scope || YOUTUBE_SCOPES,
      metadata: {
        customUrl: channelInfo.customUrl,
        thumbnailUrl: channelInfo.thumbnailUrl,
        description: channelInfo.description,
        tokenType: "bearer",
      },
      connectedAt: new Date(),
    },
    update: {
      status: "CONNECTED",
      platformAccountId: channelInfo.channelId,
      platformAccountName: channelInfo.title,
      platformAccountHandle: handle,
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiresAt,
      scopes: scope || YOUTUBE_SCOPES,
      metadata: {
        customUrl: channelInfo.customUrl,
        thumbnailUrl: channelInfo.thumbnailUrl,
        description: channelInfo.description,
        tokenType: "bearer",
      },
      connectedAt: new Date(),
      disconnectedAt: null,
    },
  });
}

/**
 * Refreshes an expired YouTube access token using Google's token endpoint.
 */
export async function refreshYouTubeAccessToken(
  refreshToken: string
): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
}> {
  const config = assertGoogleConfigured();

  const bodyParams = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: bodyParams.toString(),
  });

  const data = await res.json();

  if (!res.ok || data.error) {
    const errorMsg =
      data.error_description || data.error || "Failed to refresh Google access token.";
    if (
      data.error === "invalid_grant" ||
      errorMsg.toLowerCase().includes("revoked") ||
      errorMsg.toLowerCase().includes("expired")
    ) {
      throw new Error(
        `Failed to refresh YouTube access token: ${errorMsg}. Reauthorization is required.`
      );
    }
    throw new Error(errorMsg);
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token, // Google may or may not return a new refresh token
    expiresInSeconds: Number(data.expires_in) || 3600,
  };
}
