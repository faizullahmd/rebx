import "server-only";

import { prisma } from "@/lib/prisma";
import { encryptToken } from "@/lib/security/encryption";
import type { SocialMediaAccount } from "@prisma/client";

export const DEFAULT_META_GRAPH_API_VERSION = "v27.0";

export interface MetaConfig {
  appId: string;
  appSecret: string;
  instagramAppId: string;
  instagramAppSecret: string;
  graphApiVersion: string;
  instagramRedirectUri: string;
  facebookRedirectUri: string;
}

export interface InstagramAccountInfo {
  userId: string;
  username: string;
  name: string;
  accountType: "BUSINESS" | "CREATOR" | "PERSONAL" | string;
}

export interface FacebookPageCandidate {
  id: string;
  name: string;
  category?: string;
  accessToken: string;
  tasks: string[];
  canPublish: boolean;
}

/**
 * Retrieves Meta developer app configuration from environment variables.
 * Centralized API version management defaults to the latest stable Graph API (v22.0).
 */
export function getMetaConfig(): MetaConfig {
  const baseUrl =
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";

  const appId = process.env.META_APP_ID || "";
  const appSecret = process.env.META_APP_SECRET || "";

  return {
    appId,
    appSecret,
    instagramAppId: process.env.META_INSTAGRAM_APP_ID || appId,
    instagramAppSecret: process.env.META_INSTAGRAM_APP_SECRET || appSecret,
    graphApiVersion: process.env.META_GRAPH_API_VERSION || DEFAULT_META_GRAPH_API_VERSION,
    instagramRedirectUri:
      process.env.META_INSTAGRAM_REDIRECT_URI ||
      `${baseUrl}/api/admin/social/meta/instagram/callback`,
    facebookRedirectUri:
      process.env.META_FACEBOOK_REDIRECT_URI ||
      `${baseUrl}/api/admin/social/meta/facebook/callback`,
  };
}

/**
 * Checks whether Meta developer credentials are fully configured.
 */
export function isMetaConfigured(): boolean {
  const config = getMetaConfig();
  return Boolean(config.appId && config.appSecret);
}

/**
 * Asserts that Meta credentials are configured, throwing an informative error otherwise.
 */
export function assertMetaConfigured(): MetaConfig {
  const config = getMetaConfig();
  if (!config.appId || !config.appSecret) {
    throw new Error(
      "Meta developer credentials not configured. Please set META_APP_ID and META_APP_SECRET in your environment."
    );
  }
  return config;
}

/**
 * Checks whether Instagram Business Login credentials are configured
 * (via META_INSTAGRAM_APP_ID/SECRET or fallback META_APP_ID/SECRET).
 */
export function isInstagramConfigured(): boolean {
  const config = getMetaConfig();
  return Boolean(config.instagramAppId && config.instagramAppSecret);
}

/**
 * Asserts that Instagram Business Login credentials are configured.
 */
export function assertInstagramConfigured(): MetaConfig {
  const config = getMetaConfig();
  if (!config.instagramAppId || !config.instagramAppSecret) {
    throw new Error(
      "Instagram developer credentials not configured. Please set META_INSTAGRAM_APP_ID and META_INSTAGRAM_APP_SECRET (or META_APP_ID and META_APP_SECRET) in your environment."
    );
  }
  return config;
}

/* =====================================================================
 * INSTAGRAM OAUTH (Instagram Login for Professional Accounts)
 * ===================================================================== */

const INSTAGRAM_SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
].join(",");

/**
 * Builds the official Instagram authorization URL for Professional (Business/Creator) accounts.
 */
export function buildInstagramAuthUrl(state: string): string {
  const config = assertInstagramConfigured();
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.searchParams.set("force_reauth", "true");
  url.searchParams.set("client_id", config.instagramAppId);
  url.searchParams.set("redirect_uri", config.instagramRedirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", INSTAGRAM_SCOPES);
  url.searchParams.set("state", state);

  return url.toString();
}

/**
 * Exchanges the authorization code received from Instagram for a short-lived access token.
 */
export async function exchangeInstagramCode(
  code: string,
  redirectUri?: string
): Promise<{ shortLivedToken: string; userId: string }> {
  const config = assertInstagramConfigured();
  const targetRedirect = redirectUri || config.instagramRedirectUri;

  const body = new URLSearchParams({
    client_id: config.instagramAppId,
    client_secret: config.instagramAppSecret,
    grant_type: "authorization_code",
    redirect_uri: targetRedirect,
    code,
  });

  const res = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  const data = await res.json();
  if (!res.ok || data.error_message || data.error) {
    const errorMsg =
      data.error_message ||
      data.error?.message ||
      `Instagram token exchange failed with status ${res.status}`;
    throw new Error(errorMsg);
  }

  return {
    shortLivedToken: data.access_token,
    userId: String(data.user_id),
  };
}

/**
 * Exchanges a short-lived Instagram token for a 60-day long-lived token.
 */
export async function exchangeInstagramLongLivedToken(
  shortLivedToken: string
): Promise<{ longLivedToken: string; expiresInSeconds: number }> {
  const config = assertInstagramConfigured();

  const url = new URL("https://graph.instagram.com/access_token");
  url.searchParams.set("grant_type", "ig_exchange_token");
  url.searchParams.set("client_secret", config.instagramAppSecret);
  url.searchParams.set("access_token", shortLivedToken);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error?.message || "Failed to exchange for Instagram long-lived token."
    );
  }

  return {
    longLivedToken: data.access_token,
    expiresInSeconds: Number(data.expires_in) || 5184000, // 60 days default
  };
}

/**
 * Refreshes an active long-lived Instagram access token for an additional 60 days.
 * Note: Must be called while the token is still valid (at least 24 hours old and not yet expired).
 * Once a token has expired, refresh is rejected by Meta and the administrator must reauthorize.
 */
export async function refreshInstagramLongLivedToken(
  accessToken: string
): Promise<{ refreshedToken: string; expiresInSeconds: number }> {
  const url = new URL("https://graph.instagram.com/refresh_access_token");
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", accessToken);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    const errorDetails = data.error?.message || "Refresh rejected by Instagram.";
    throw new Error(
      `Failed to refresh Instagram access token: ${errorDetails} Reauthorization is required.`
    );
  }

  return {
    refreshedToken: data.access_token,
    expiresInSeconds: Number(data.expires_in) || 5184000,
  };
}

/**
 * Fetches the professional Instagram account profile.
 * Verifies that the account is a Business or Creator account (personal accounts disallowed).
 */
export async function getInstagramAccountDetails(
  accessToken: string
): Promise<InstagramAccountInfo> {
  const config = getMetaConfig();
  const url = new URL(`https://graph.instagram.com/${config.graphApiVersion}/me`);
  url.searchParams.set("fields", "user_id,username,name,account_type");
  url.searchParams.set("access_token", accessToken);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error?.message || "Failed to fetch Instagram account details."
    );
  }

  const accountType = (data.account_type || "").toUpperCase();
  if (accountType !== "BUSINESS" && accountType !== "CREATOR") {
    throw new Error(
      `Only Instagram Professional (Business or Creator) accounts are supported. Found account type: "${accountType || "PERSONAL"}". Please convert this account in Instagram Settings.`
    );
  }

  return {
    userId: String(data.user_id || data.id),
    username: data.username || "",
    name: data.name || data.username || "",
    accountType,
  };
}

/**
 * Encrypts tokens and persists the verified Instagram connection for the acting administrator.
 */
export async function saveInstagramConnection({
  adminId,
  accountInfo,
  token,
  expiresInSeconds,
}: {
  adminId: number;
  accountInfo: InstagramAccountInfo;
  token: string;
  expiresInSeconds: number;
}): Promise<SocialMediaAccount> {
  const encryptedAccessToken = encryptToken(token);
  const tokenExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

  return prisma.socialMediaAccount.upsert({
    where: {
      connectedByAdminId_platform: {
        connectedByAdminId: adminId,
        platform: "INSTAGRAM",
      },
    },
    create: {
      platform: "INSTAGRAM",
      status: "CONNECTED",
      connectedByAdminId: adminId,
      platformAccountId: accountInfo.userId,
      platformAccountName: accountInfo.name,
      platformAccountHandle: `@${accountInfo.username}`,
      encryptedAccessToken,
      tokenExpiresAt,
      scopes: INSTAGRAM_SCOPES,
      metadata: {
        accountType: accountInfo.accountType,
        tokenType: "long_lived_user",
      },
      connectedAt: new Date(),
    },
    update: {
      status: "CONNECTED",
      platformAccountId: accountInfo.userId,
      platformAccountName: accountInfo.name,
      platformAccountHandle: `@${accountInfo.username}`,
      encryptedAccessToken,
      tokenExpiresAt,
      scopes: INSTAGRAM_SCOPES,
      metadata: {
        accountType: accountInfo.accountType,
        tokenType: "long_lived_user",
      },
      connectedAt: new Date(),
      disconnectedAt: null,
    },
  });
}

/* =====================================================================
 * FACEBOOK OAUTH (Official REBX Facebook Page)
 * ===================================================================== */

const FACEBOOK_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "business_management",
].join(",");

/**
 * Builds the official Facebook Login authorization URL for Page access.
 */
export function buildFacebookAuthUrl(state: string): string {
  const config = assertMetaConfigured();
  const url = new URL(
    `https://www.facebook.com/${config.graphApiVersion}/dialog/oauth`
  );
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("redirect_uri", config.facebookRedirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", FACEBOOK_SCOPES);
  url.searchParams.set("response_type", "code");

  return url.toString();
}

/**
 * Exchanges the Facebook authorization code for a user access token.
 */
export async function exchangeFacebookCode(
  code: string,
  redirectUri?: string
): Promise<{ userAccessToken: string; expiresInSeconds: number }> {
  const config = assertMetaConfigured();
  const targetRedirect = redirectUri || config.facebookRedirectUri;

  const url = new URL(
    `https://graph.facebook.com/${config.graphApiVersion}/oauth/access_token`
  );
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("client_secret", config.appSecret);
  url.searchParams.set("redirect_uri", targetRedirect);
  url.searchParams.set("code", code);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error?.message || "Failed to exchange Facebook authorization code."
    );
  }

  return {
    userAccessToken: data.access_token,
    expiresInSeconds: Number(data.expires_in) || 5184000,
  };
}

/**
 * Exchanges a short-lived user token for a long-lived user token.
 */
export async function exchangeFacebookLongLivedUserToken(
  shortLivedToken: string
): Promise<{ longLivedUserToken: string; expiresInSeconds: number }> {
  const config = assertMetaConfigured();

  const url = new URL(
    `https://graph.facebook.com/${config.graphApiVersion}/oauth/access_token`
  );
  url.searchParams.set("grant_type", "fb_exchange_token");
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("client_secret", config.appSecret);
  url.searchParams.set("fb_exchange_token", shortLivedToken);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error?.message || "Failed to exchange for Facebook long-lived user token."
    );
  }

  return {
    longLivedUserToken: data.access_token,
    expiresInSeconds: Number(data.expires_in) || 5184000,
  };
}

/**
 * Retrieves the Facebook Pages manageable by the authorizing administrator.
 * Evaluates tasks to verify whether each page has publishing permission (e.g. CREATE_CONTENT, MANAGE).
 */
export async function getFacebookManageablePages(
  userAccessToken: string
): Promise<FacebookPageCandidate[]> {
  const config = getMetaConfig();
  const url = new URL(
    `https://graph.facebook.com/${config.graphApiVersion}/me/accounts`
  );
  url.searchParams.set(
    "fields",
    "id,name,category,access_token,tasks"
  );
  url.searchParams.set("access_token", userAccessToken);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    throw new Error(
      data.error?.message || "Failed to fetch Facebook Pages managed by user."
    );
  }

  const rawPages: any[] = data.data || [];
  return rawPages.map((p) => {
    const tasks: string[] = Array.isArray(p.tasks) ? p.tasks : [];
    // Required task for video / post creation on a Facebook Page:
    // CREATE_CONTENT, MANAGE, or MODERATE
    const canPublish =
      tasks.includes("CREATE_CONTENT") ||
      tasks.includes("MANAGE") ||
      tasks.includes("MODERATE");

    return {
      id: String(p.id),
      name: p.name || `Page ${p.id}`,
      category: p.category || "Facebook Page",
      accessToken: p.access_token,
      tasks,
      canPublish,
    };
  });
}

/**
 * Encrypts the verified Page Access Token and persists the connection for the acting administrator.
 */
export async function saveFacebookPageConnection({
  adminId,
  page,
}: {
  adminId: number;
  page: FacebookPageCandidate;
  expiresInSeconds?: number;
}): Promise<SocialMediaAccount> {
  if (!page.canPublish) {
    throw new Error(
      `Administrator does not have publishing permissions (CREATE_CONTENT) for Facebook Page "${page.name}".`
    );
  }

  const encryptedAccessToken = encryptToken(page.accessToken);
  // In accordance with official Meta architecture, Facebook Page tokens obtained
  // from a long-lived user token have an indefinite lifetime (do not expire until revoked
  // or user permissions change).
  const tokenExpiresAt = null;

  return prisma.socialMediaAccount.upsert({
    where: {
      connectedByAdminId_platform: {
        connectedByAdminId: adminId,
        platform: "FACEBOOK",
      },
    },
    create: {
      platform: "FACEBOOK",
      status: "CONNECTED",
      connectedByAdminId: adminId,
      platformAccountId: page.id,
      platformAccountName: page.name,
      platformAccountHandle: page.category || "Official Page",
      encryptedAccessToken,
      tokenExpiresAt,
      scopes: FACEBOOK_SCOPES,
      metadata: {
        category: page.category,
        tasks: page.tasks,
        tokenType: "page_access_token",
        tokenLifetime: "indefinite_until_revoked",
      },
      connectedAt: new Date(),
    },
    update: {
      status: "CONNECTED",
      platformAccountId: page.id,
      platformAccountName: page.name,
      platformAccountHandle: page.category || "Official Page",
      encryptedAccessToken,
      tokenExpiresAt,
      scopes: FACEBOOK_SCOPES,
      metadata: {
        category: page.category,
        tasks: page.tasks,
        tokenType: "page_access_token",
        tokenLifetime: "indefinite_until_revoked",
      },
      connectedAt: new Date(),
      disconnectedAt: null,
    },
  });
}

/**
 * Inspects a Meta token's validity using the Graph API debug_token endpoint.
 * Detects whether a token is valid, expired, or revoked (e.g., password change,
 * app deauthorized, or Page admin permissions modified).
 */
export async function inspectMetaTokenValidity(
  inputToken: string
): Promise<{
  isValid: boolean;
  appId?: string;
  type?: string;
  expiresAt?: Date | null;
  scopes?: string[];
  errorCode?: number;
  errorSubcode?: number;
  errorMessage?: string;
  isRevoked: boolean;
}> {
  const config = assertMetaConfigured();
  const appAccessToken = `${config.appId}|${config.appSecret}`;

  const url = new URL(
    `https://graph.facebook.com/${config.graphApiVersion}/debug_token`
  );
  url.searchParams.set("input_token", inputToken);
  url.searchParams.set("access_token", appAccessToken);

  const res = await fetch(url.toString(), { method: "GET" });
  const data = await res.json();

  if (!res.ok || data.error) {
    const error = data.error || {};
    const isRevoked =
      error.code === 190 ||
      [458, 460, 463, 467, 490].includes(Number(error.error_subcode));
    return {
      isValid: false,
      errorCode: error.code,
      errorSubcode: error.error_subcode,
      errorMessage: error.message || "Failed to inspect token",
      isRevoked,
    };
  }

  const tokenData = data.data || {};
  const isRevoked =
    !tokenData.is_valid &&
    (tokenData.error?.code === 190 ||
      [458, 460, 463, 467, 490].includes(Number(tokenData.error?.subcode)));

  return {
    isValid: Boolean(tokenData.is_valid),
    appId: tokenData.app_id,
    type: tokenData.type,
    expiresAt: tokenData.expires_at ? new Date(tokenData.expires_at * 1000) : null,
    scopes: tokenData.scopes || [],
    errorCode: tokenData.error?.code,
    errorSubcode: tokenData.error?.subcode,
    errorMessage: tokenData.error?.message,
    isRevoked,
  };
}
