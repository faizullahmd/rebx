import "server-only";

import { prisma } from "@/lib/prisma";
import { decryptToken, encryptToken } from "@/lib/security/encryption";
import { refreshInstagramLongLivedToken } from "@/lib/security/meta-oauth";
import { refreshYouTubeAccessToken } from "@/lib/security/google-oauth";
import { refreshXAccessToken } from "@/lib/security/x-oauth";
import type { SocialMediaAccount } from "@prisma/client";

export * from "./social-accounts-types";
import type {
  SocialPlatform,
  SocialConnectionStatus,
  SafeSocialMediaAccount,
} from "./social-accounts-types";

/**
 * Checks whether an account's access token has expired.
 */
export function isSocialAccountTokenExpired(account: {
  tokenExpiresAt?: Date | null;
  status: SocialConnectionStatus;
}): boolean {
  if (account.status !== "CONNECTED") return false;
  if (!account.tokenExpiresAt) return false;
  return new Date(account.tokenExpiresAt).getTime() <= Date.now();
}

/**
 * Sanitizes a raw database SocialMediaAccount into a SafeSocialMediaAccount DTO.
 * Explicitly strips all encrypted access tokens, refresh tokens, and sensitive internal payload.
 * Evaluates real-time token expiry: if tokenExpiresAt has elapsed, marks status as EXPIRED.
 */
export function sanitizeSocialAccount(
  account: SocialMediaAccount & {
    connectedByAdmin?: {
      id: number;
      name: string | null;
      email: string | null;
    } | null;
  },
  currentAdminId: number
): SafeSocialMediaAccount {
  const isOwner = account.connectedByAdminId === currentAdminId;

  // Real-time expiry check:
  // For platforms without a refresh token (e.g. Instagram) or where no refresh token is stored:
  // if tokenExpiresAt has elapsed, the connection is EXPIRED.
  // For accounts with an active offline refresh token (e.g. YouTube), the connection remains
  // CONNECTED because the worker and preflight can seamlessly refresh the short-lived access token.
  const hasRefreshToken = Boolean(
    account.encryptedRefreshToken || (account as any).hasRefreshToken
  );

  const isExpired =
    account.status === "CONNECTED" &&
    !hasRefreshToken &&
    account.tokenExpiresAt !== null &&
    new Date(account.tokenExpiresAt).getTime() <= Date.now();

  const effectiveStatus: SocialConnectionStatus = isExpired
    ? "EXPIRED"
    : account.status;

  // Parse comma-separated or JSON scopes safely
  let scopesList: string[] = [];
  if (account.scopes) {
    try {
      if (account.scopes.startsWith("[")) {
        scopesList = JSON.parse(account.scopes);
      } else {
        scopesList = account.scopes.split(",").map((s) => s.trim()).filter(Boolean);
      }
    } catch {
      scopesList = [account.scopes];
    }
  }

  return {
    id: account.id,
    platform: account.platform,
    status: effectiveStatus,
    connectedByAdminId: account.connectedByAdminId,
    connectedByAdminName: account.connectedByAdmin?.name ?? null,
    connectedByAdminEmail: account.connectedByAdmin?.email ?? null,
    isOwner,
    platformAccountId: account.platformAccountId,
    platformAccountName: account.platformAccountName,
    platformAccountHandle: account.platformAccountHandle,
    tokenExpiresAt: account.tokenExpiresAt,
    scopes: scopesList,
    connectedAt: account.connectedAt,
    disconnectedAt: account.disconnectedAt,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

/**
 * Lists all official social media accounts configured in the system.
 * Returns safe DTOs tagged with `isOwner` relative to the current administrator.
 */
export async function listSocialMediaAccounts(
  currentAdminId: number
): Promise<SafeSocialMediaAccount[]> {
  const accounts = await prisma.socialMediaAccount.findMany({
    include: {
      connectedByAdmin: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: [{ platform: "asc" }, { createdAt: "desc" }],
  });

  return accounts.map((acc) => sanitizeSocialAccount(acc, currentAdminId));
}

/**
 * Fetch a social media account by ID with ownership verification helper.
 */
export async function getSocialAccountById(
  accountId: string
): Promise<SocialMediaAccount | null> {
  return prisma.socialMediaAccount.findUnique({
    where: { id: accountId },
  });
}

/**
 * Verify whether a specific administrator owns a social media connection.
 */
export async function verifySocialAccountOwnership(
  accountId: string,
  adminId: number
): Promise<{ isOwner: boolean; account: SocialMediaAccount | null }> {
  const account = await prisma.socialMediaAccount.findUnique({
    where: { id: accountId },
  });

  if (!account) {
    return { isOwner: false, account: null };
  }

  return {
    isOwner: account.connectedByAdminId === adminId,
    account,
  };
}

/**
 * Gets the current active connection for a platform, if any exists.
 */
export async function getActivePlatformConnection(
  platform: SocialPlatform,
  currentAdminId?: number
): Promise<SafeSocialMediaAccount | null> {
  const whereClause: {
    platform: SocialPlatform;
    status: SocialConnectionStatus;
    connectedByAdminId?: number;
  } = {
    platform,
    status: "CONNECTED",
  };

  if (currentAdminId) {
    whereClause.connectedByAdminId = currentAdminId;
  }

  const account = await prisma.socialMediaAccount.findFirst({
    where: whereClause,
    include: {
      connectedByAdmin: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!account) return null;
  return sanitizeSocialAccount(account, currentAdminId ?? 0);
}

/**
 * Renews an Instagram account's long-lived access token on demand.
 * Validates admin ownership, decrypts the token, calls Meta's refresh endpoint,
 * re-encrypts the refreshed token, and updates tokenExpiresAt.
 *
 * NOTE: This is an on-demand renewal function. Automated scheduled background renewal
 * (e.g. daily cron refreshing tokens approaching expiration) is planned for Phase 2 Step 3 (Publishing Phase).
 */
export async function renewInstagramAccountToken(
  accountId: string,
  adminId: number
): Promise<{ success: boolean; account?: SafeSocialMediaAccount; error?: string }> {
  const { isOwner, account } = await verifySocialAccountOwnership(accountId, adminId);
  if (!isOwner || !account) {
    return { success: false, error: "Unauthorized or account not found." };
  }

  if (account.platform !== "INSTAGRAM") {
    return {
      success: false,
      error: "Token renewal is only applicable to Instagram long-lived tokens.",
    };
  }

  if (!account.encryptedAccessToken) {
    return { success: false, error: "No encrypted token found for this account." };
  }

  try {
    const currentToken = decryptToken(account.encryptedAccessToken);
    const { refreshedToken, expiresInSeconds } =
      await refreshInstagramLongLivedToken(currentToken);
    const newEncryptedToken = encryptToken(refreshedToken);
    const newExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    const updated = await prisma.socialMediaAccount.update({
      where: { id: accountId },
      data: {
        encryptedAccessToken: newEncryptedToken,
        tokenExpiresAt: newExpiresAt,
        status: "CONNECTED",
        updatedAt: new Date(),
      },
      include: {
        connectedByAdmin: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    return { success: true, account: sanitizeSocialAccount(updated, adminId) };
  } catch (err: any) {
    // If Meta indicates token expired or invalid, update status accordingly
    if (
      err.message?.toLowerCase().includes("reauthorization") ||
      err.message?.toLowerCase().includes("expired")
    ) {
      await prisma.socialMediaAccount.update({
        where: { id: accountId },
        data: { status: "EXPIRED" },
      });
    }
    return {
      success: false,
      error: err.message || "Failed to renew Instagram token.",
    };
  }
}

/**
 * Marks a social media account as REVOKED when Meta reports token invalidation
 * (e.g. Error 190 / subcodes 458, 460, 463, 467, 490, or debug_token is_valid: false).
 */
export async function markSocialAccountRevoked(
  accountId: string,
  adminId: number,
  reason: string
): Promise<{ success: boolean; account?: SafeSocialMediaAccount; error?: string }> {
  const { isOwner, account } = await verifySocialAccountOwnership(accountId, adminId);
  if (!isOwner || !account) {
    return { success: false, error: "Unauthorized or account not found." };
  }

  const existingMeta = (account.metadata as Record<string, any>) || {};
  const updated = await prisma.socialMediaAccount.update({
    where: { id: accountId },
    data: {
      status: "REVOKED",
      metadata: {
        ...existingMeta,
        revocationReason: reason,
        revokedAt: new Date().toISOString(),
      },
      updatedAt: new Date(),
    },
    include: {
      connectedByAdmin: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  return { success: true, account: sanitizeSocialAccount(updated, adminId) };
}

/**
 * Renews an expired YouTube access token using the stored refresh token.
 * Validates admin ownership, decrypts the refresh token, calls Google's token endpoint,
 * re-encrypts the new access token, preserves the existing refresh token if not replaced,
 * and updates tokenExpiresAt.
 */
export async function renewYouTubeAccountToken(
  accountId: string,
  adminId: number
): Promise<{ success: boolean; account?: SafeSocialMediaAccount; error?: string }> {
  const { isOwner, account } = await verifySocialAccountOwnership(accountId, adminId);
  if (!isOwner || !account) {
    return { success: false, error: "Unauthorized or account not found." };
  }

  if (account.platform !== "YOUTUBE") {
    return {
      success: false,
      error: "Token renewal is only applicable to YouTube connections with a refresh token.",
    };
  }

  if (!account.encryptedRefreshToken) {
    return {
      success: false,
      error: "No refresh token found for this YouTube account. Reauthorization is required.",
    };
  }

  try {
    const currentRefreshToken = decryptToken(account.encryptedRefreshToken);
    const { accessToken, refreshToken, expiresInSeconds } =
      await refreshYouTubeAccessToken(currentRefreshToken);

    const newEncryptedAccessToken = encryptToken(accessToken);
    // If Google returned a new refresh token, encrypt it; otherwise preserve existing
    const newEncryptedRefreshToken = refreshToken
      ? encryptToken(refreshToken)
      : account.encryptedRefreshToken;

    const newExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    const updated = await prisma.socialMediaAccount.update({
      where: { id: accountId },
      data: {
        encryptedAccessToken: newEncryptedAccessToken,
        encryptedRefreshToken: newEncryptedRefreshToken,
        tokenExpiresAt: newExpiresAt,
        status: "CONNECTED",
        updatedAt: new Date(),
      },
      include: {
        connectedByAdmin: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    return { success: true, account: sanitizeSocialAccount(updated, adminId) };
  } catch (err: any) {
    // If authorization was revoked or refresh token expired (invalid_grant)
    if (
      err.message?.toLowerCase().includes("reauthorization") ||
      err.message?.toLowerCase().includes("invalid_grant") ||
      err.message?.toLowerCase().includes("revoked")
    ) {
      await prisma.socialMediaAccount.update({
        where: { id: accountId },
        data: { status: "REVOKED" },
      });
    }
    return {
      success: false,
      error: err.message || "Failed to renew YouTube access token.",
    };
  }
}

/**
 * Renews an expired X (Twitter) access token using the stored refresh token.
 * Validates admin ownership, decrypts the refresh token, calls X's token endpoint,
 * re-encrypts the new access token, preserves the existing refresh token if not replaced,
 * and updates tokenExpiresAt.
 */
export async function renewXAccountToken(
  accountId: string,
  adminId: number
): Promise<{ success: boolean; account?: SafeSocialMediaAccount; error?: string }> {
  const { isOwner, account } = await verifySocialAccountOwnership(accountId, adminId);
  if (!isOwner || !account) {
    return { success: false, error: "Unauthorized or account not found." };
  }

  if (account.platform !== "X") {
    return {
      success: false,
      error: "Token renewal is only applicable to X connections with a refresh token.",
    };
  }

  if (!account.encryptedRefreshToken) {
    return {
      success: false,
      error: "No refresh token found for this X account. Reauthorization is required.",
    };
  }

  try {
    const currentRefreshToken = decryptToken(account.encryptedRefreshToken);
    const { accessToken, refreshToken, expiresInSeconds } =
      await refreshXAccessToken(currentRefreshToken);

    const newEncryptedAccessToken = encryptToken(accessToken);
    // If X returned a rotated refresh token, encrypt it; otherwise preserve existing
    const newEncryptedRefreshToken = refreshToken
      ? encryptToken(refreshToken)
      : account.encryptedRefreshToken;

    const newExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    // Atomic concurrency protection: ensure we only update if encryptedRefreshToken has not been rotated by a concurrent refresh
    await prisma.socialMediaAccount.updateMany({
      where: {
        id: accountId,
        encryptedRefreshToken: account.encryptedRefreshToken,
      },
      data: {
        encryptedAccessToken: newEncryptedAccessToken,
        encryptedRefreshToken: newEncryptedRefreshToken,
        tokenExpiresAt: newExpiresAt,
        status: "CONNECTED",
        updatedAt: new Date(),
      },
    });

    const updated = await prisma.socialMediaAccount.findUnique({
      where: { id: accountId },
      include: {
        connectedByAdmin: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!updated) {
      return { success: false, error: "Account not found after update." };
    }

    return { success: true, account: sanitizeSocialAccount(updated, adminId) };
  } catch (err: any) {
    // If authorization was revoked or refresh token expired (invalid_grant)
    if (
      err.message?.toLowerCase().includes("reauthorization") ||
      err.message?.toLowerCase().includes("invalid_grant") ||
      err.message?.toLowerCase().includes("revoked")
    ) {
      // Check if another concurrent request already rotated the token before marking REVOKED
      const current = await prisma.socialMediaAccount.findUnique({
        where: { id: accountId },
        include: {
          connectedByAdmin: {
            select: { id: true, name: true, email: true },
          },
        },
      });

      if (
        current &&
        current.encryptedRefreshToken !== account.encryptedRefreshToken &&
        current.status === "CONNECTED"
      ) {
        return { success: true, account: sanitizeSocialAccount(current, adminId) };
      }

      await prisma.socialMediaAccount.update({
        where: { id: accountId },
        data: { status: "REVOKED" },
      });
    }
    return {
      success: false,
      error: err.message || "Failed to renew X access token.",
    };
  }
}
