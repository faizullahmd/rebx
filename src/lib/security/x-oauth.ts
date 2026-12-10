import "server-only";

import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { encryptToken } from "@/lib/security/encryption";
import type { SocialMediaAccount } from "@prisma/client";

export interface XConfig {
  clientId: string;
  clientSecret?: string;
  xRedirectUri: string;
}

export interface XAccountInfo {
  id: string;
  name: string;
  username: string;
  profileImageUrl?: string | null;
}

export interface XTokenExchangeResult {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scope?: string;
  tokenType?: string;
}

export const X_SCOPES = [
  "users.read",
  "tweet.read",
  "tweet.write",
  "media.write",
  "offline.access",
].join(" ");

/**
 * Retrieves X OAuth 2.0 configuration from environment variables.
 */
export function getXConfig(): XConfig {
  const baseUrl =
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";

  return {
    clientId: process.env.X_CLIENT_ID || "",
    clientSecret: process.env.X_CLIENT_SECRET || undefined,
    xRedirectUri:
      process.env.X_REDIRECT_URI || `${baseUrl}/api/admin/social/x/callback`,
  };
}

/**
 * Checks whether X OAuth developer credentials are fully configured.
 * Note: clientSecret is optional if the X App is registered as a Public Client.
 */
export function isXConfigured(): boolean {
  const config = getXConfig();
  return Boolean(config.clientId);
}

/**
 * Asserts that X credentials are configured, throwing an informative error otherwise.
 */
export function assertXConfigured(): XConfig {
  const config = getXConfig();
  if (!config.clientId) {
    throw new Error(
      "X (Twitter) OAuth credentials not configured. Please set X_CLIENT_ID in your environment."
    );
  }
  return config;
}

/**
 * Generates a cryptographically secure random PKCE code verifier (RFC 7636).
 * Produces a 43-character base64url string with 256 bits of entropy.
 */
export function generatePkceVerifier(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Generates an S256 PKCE code challenge from a code verifier.
 * Challenge = BASE64URL(SHA256(verifier))
 */
export function generatePkceChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

/**
 * Builds the official X OAuth 2.0 authorization URL with PKCE (S256).
 */
export function buildXAuthUrl(state: string, codeChallenge: string): string {
  const config = assertXConfigured();
  const url = new URL("https://x.com/i/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.xRedirectUri);
  url.searchParams.set("scope", X_SCOPES);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");

  return url.toString();
}

/**
 * Exchanges an X authorization code and PKCE code_verifier for access and refresh tokens.
 * Supports both Confidential Clients (HTTP Basic Auth) and Public Clients (client_id in body).
 */
export async function exchangeXCode(
  code: string,
  codeVerifier: string,
  redirectUri?: string
): Promise<XTokenExchangeResult> {
  const config = assertXConfigured();
  const targetRedirect = redirectUri || config.xRedirectUri;

  const bodyParams = new URLSearchParams({
    code,
    grant_type: "authorization_code",
    redirect_uri: targetRedirect,
    code_verifier: codeVerifier,
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };

  // If clientSecret is configured, use HTTP Basic authentication (Confidential Client)
  if (config.clientSecret) {
    const basicAuth = Buffer.from(
      `${config.clientId}:${config.clientSecret}`
    ).toString("base64");
    headers["Authorization"] = `Basic ${basicAuth}`;
  } else {
    // Public Client: client_id in body
    bodyParams.set("client_id", config.clientId);
  }

  const res = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers,
    body: bodyParams.toString(),
  });

  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error_description ||
        data.error ||
        "Failed to exchange X authorization code for tokens."
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresInSeconds: Number(data.expires_in) || 7200,
    scope: data.scope,
    tokenType: data.token_type,
  };
}

/**
 * Retrieves the authenticated X user identity using the X API v2 /2/users/me endpoint.
 */
export async function getXAccountDetails(
  accessToken: string
): Promise<XAccountInfo> {
  const url = new URL("https://api.x.com/2/users/me");
  url.searchParams.set(
    "user.fields",
    "id,name,username,profile_image_url"
  );

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const data = await res.json();

  if (!res.ok || data.errors || !data.data) {
    const errorMsg =
      data.detail ||
      data.errors?.[0]?.message ||
      data.title ||
      "Failed to retrieve X account details.";
    throw new Error(errorMsg);
  }

  const user = data.data;

  if (!user.id || !user.username) {
    throw new Error("Invalid user identity payload returned by X.");
  }

  return {
    id: String(user.id),
    name: user.name || user.username,
    username: user.username,
    profileImageUrl: user.profile_image_url || null,
  };
}

/**
 * Saves or updates a verified X connection in the database.
 * IMPORTANT: Preserves existing encryptedRefreshToken if X omits a replacement token.
 */
export async function saveXConnection({
  adminId,
  accountInfo,
  accessToken,
  refreshToken,
  expiresInSeconds,
  scope,
}: {
  adminId: number;
  accountInfo: XAccountInfo;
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
        platform: "X",
      },
    },
  });

  let encryptedRefreshToken: string | null = null;
  if (refreshToken) {
    encryptedRefreshToken = encryptToken(refreshToken);
  } else if (existingAccount?.encryptedRefreshToken) {
    // Preserve existing refresh token when X does not return a new one
    encryptedRefreshToken = existingAccount.encryptedRefreshToken;
  }

  const handle = accountInfo.username.startsWith("@")
    ? accountInfo.username
    : `@${accountInfo.username}`;

  return prisma.socialMediaAccount.upsert({
    where: {
      connectedByAdminId_platform: {
        connectedByAdminId: adminId,
        platform: "X",
      },
    },
    create: {
      platform: "X",
      status: "CONNECTED",
      connectedByAdminId: adminId,
      platformAccountId: accountInfo.id,
      platformAccountName: accountInfo.name,
      platformAccountHandle: handle,
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiresAt,
      scopes: scope || X_SCOPES,
      metadata: {
        username: accountInfo.username,
        profileImageUrl: accountInfo.profileImageUrl,
        tokenType: "bearer",
      },
      connectedAt: new Date(),
    },
    update: {
      status: "CONNECTED",
      platformAccountId: accountInfo.id,
      platformAccountName: accountInfo.name,
      platformAccountHandle: handle,
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenExpiresAt,
      scopes: scope || X_SCOPES,
      metadata: {
        username: accountInfo.username,
        profileImageUrl: accountInfo.profileImageUrl,
        tokenType: "bearer",
      },
      connectedAt: new Date(),
      disconnectedAt: null,
    },
  });
}

/**
 * Refreshes an expired X access token using the X token endpoint.
 * Supports token rotation: returns a new refresh token if X issues one.
 */
export async function refreshXAccessToken(
  refreshToken: string
): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
}> {
  const config = assertXConfigured();

  const bodyParams = new URLSearchParams({
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };

  if (config.clientSecret) {
    const basicAuth = Buffer.from(
      `${config.clientId}:${config.clientSecret}`
    ).toString("base64");
    headers["Authorization"] = `Basic ${basicAuth}`;
  } else {
    bodyParams.set("client_id", config.clientId);
  }

  const res = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers,
    body: bodyParams.toString(),
  });

  const data = await res.json();

  if (!res.ok || data.error) {
    const errorMsg =
      data.error_description || data.error || "Failed to refresh X access token.";
    if (
      data.error === "invalid_grant" ||
      errorMsg.toLowerCase().includes("revoked") ||
      errorMsg.toLowerCase().includes("expired")
    ) {
      throw new Error(
        `Failed to refresh X access token: ${errorMsg}. Reauthorization is required.`
      );
    }
    throw new Error(errorMsg);
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token, // X may rotate the refresh token
    expiresInSeconds: Number(data.expires_in) || 7200,
  };
}
