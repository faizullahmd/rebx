"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/session";
import {
  listSocialMediaAccounts,
  verifySocialAccountOwnership,
  renewInstagramAccountToken,
  renewYouTubeAccountToken,
  renewXAccountToken,
  markSocialAccountRevoked,
  type SafeSocialMediaAccount,
  type SocialPlatform,
} from "@/lib/data/social-accounts";
import { isMetaConfigured } from "@/lib/security/meta-oauth";
import {
  isGoogleConfigured,
  saveYouTubeConnection,
  type YouTubeChannelInfo,
} from "@/lib/security/google-oauth";
import {
  isXConfigured,
  saveXConnection,
  type XAccountInfo,
} from "@/lib/security/x-oauth";
import { decryptToken } from "@/lib/security/encryption";

export type SocialAccountActionResult = {
  success: boolean;
  message: string;
  error?: string;
  data?: SafeSocialMediaAccount[];
};

export interface SafeFacebookPageOption {
  id: string;
  name: string;
  category?: string;
  tasks: string[];
  canPublish: boolean;
}

export interface SafeYouTubeChannelOption {
  channelId: string;
  title: string;
  customUrl?: string | null;
  description?: string | null;
  thumbnailUrl?: string | null;
}

export interface SafeXAccountOption {
  id: string;
  name: string;
  username: string;
  profileImageUrl?: string | null;
}

/**
 * Lists all social media accounts with ownership tagging for the current admin.
 */
export async function getSocialMediaAccountsAction(): Promise<{
  success: boolean;
  accounts: SafeSocialMediaAccount[];
  currentAdminId: number;
  currentAdminName: string | null;
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");
    const accounts = await listSocialMediaAccounts(admin.id);

    return {
      success: true,
      accounts,
      currentAdminId: admin.id,
      currentAdminName: admin.name,
    };
  } catch (error: any) {
    return {
      success: false,
      accounts: [],
      currentAdminId: 0,
      currentAdminName: null,
      error: error?.message || "Failed to load social accounts.",
    };
  }
}

/**
 * Initiates an OAuth connection for a social platform.
 *
 * For Meta (Instagram and Facebook):
 * - Checks whether Meta credentials (META_APP_ID, META_APP_SECRET) are configured.
 * - Returns the secure start route URL for redirection.
 *
 * For YouTube and X:
 * - Returns an informative message indicating separate Step 2B scheduling.
 */
export async function initiateSocialAccountConnectionAction(
  platform: SocialPlatform
): Promise<{
  success: boolean;
  isPlaceholder?: boolean;
  isConfigured?: boolean;
  redirectUrl?: string;
  message?: string;
  platform: SocialPlatform;
}> {
  await requireRole("ADMIN");

  const validPlatforms: SocialPlatform[] = [
    "INSTAGRAM",
    "FACEBOOK",
    "YOUTUBE",
    "X",
  ];

  if (!validPlatforms.includes(platform)) {
    throw new Error(`Invalid social platform: ${platform}`);
  }

  // Meta Platforms (Phase 2 – Step 2A)
  if (platform === "INSTAGRAM") {
    if (!isMetaConfigured()) {
      return {
        success: false,
        isConfigured: false,
        platform: "INSTAGRAM",
        message:
          "Meta developer credentials not configured. Please set META_APP_ID and META_APP_SECRET in your environment before connecting Instagram.",
      };
    }
    return {
      success: true,
      platform: "INSTAGRAM",
      redirectUrl: "/api/admin/social/meta/instagram/start",
    };
  }

  if (platform === "FACEBOOK") {
    if (!isMetaConfigured()) {
      return {
        success: false,
        isConfigured: false,
        platform: "FACEBOOK",
        message:
          "Meta developer credentials not configured. Please set META_APP_ID and META_APP_SECRET in your environment before connecting Facebook.",
      };
    }
    return {
      success: true,
      platform: "FACEBOOK",
      redirectUrl: "/api/admin/social/meta/facebook/start",
    };
  }

  // Google / YouTube (Phase 2 – Step 2B)
  if (platform === "YOUTUBE") {
    if (!isGoogleConfigured()) {
      return {
        success: false,
        isConfigured: false,
        platform: "YOUTUBE",
        message:
          "Google OAuth credentials not configured. Please set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your environment before connecting YouTube.",
      };
    }
    return {
      success: true,
      platform: "YOUTUBE",
      redirectUrl: "/api/admin/social/youtube/start",
    };
  }

  // X (Twitter) (Phase 2 – Step 2B Part 2)
  if (platform === "X") {
    if (!isXConfigured()) {
      return {
        success: false,
        isConfigured: false,
        platform: "X",
        message:
          "X (Twitter) OAuth credentials not configured. Please set X_CLIENT_ID in your environment before connecting X.",
      };
    }
    return {
      success: true,
      platform: "X",
      redirectUrl: "/api/admin/social/x/start",
    };
  }

  return {
    success: false,
    platform: platform as SocialPlatform,
    message: `Unsupported platform: ${platform}`,
  };
}

/**
 * Disconnects a social media account.
 * CRITICAL OWNERSHIP RULE: Only the administrator who connected the account can disconnect it.
 * Server-side check strictly enforces account.connectedByAdminId === admin.id.
 */
export async function disconnectSocialAccountAction(
  accountId: string
): Promise<{
  success: boolean;
  message: string;
  error?: string;
  statusCode?: number;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!accountId || typeof accountId !== "string") {
      return {
        success: false,
        message: "Account ID is required.",
        statusCode: 400,
      };
    }

    const { isOwner, account } = await verifySocialAccountOwnership(
      accountId,
      admin.id
    );

    if (!account) {
      return {
        success: false,
        message: "Social media account not found.",
        statusCode: 404,
      };
    }

    // Server-side ownership enforcement
    if (!isOwner) {
      return {
        success: false,
        message:
          "Forbidden: You cannot disconnect a social media account connected by another administrator.",
        statusCode: 403,
      };
    }

    // Update status to DISCONNECTED and clear active tokens
    await prisma.socialMediaAccount.update({
      where: { id: accountId },
      data: {
        status: "DISCONNECTED",
        disconnectedAt: new Date(),
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
      },
    });

    revalidatePath("/admin/dashboard/social-accounts");

    return {
      success: true,
      message: `${account.platform} account disconnected successfully.`,
      statusCode: 200,
    };
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to disconnect account.",
      error: error?.message,
      statusCode: 500,
    };
  }
}

/**
 * Retrieves the list of manageable Facebook Pages for an active page selection flow.
 * Strips all tokens before sending page metadata to the client.
 */
export async function getPendingFacebookPagesAction(
  selectionState: string
): Promise<{
  success: boolean;
  pages: SafeFacebookPageOption[];
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!selectionState || typeof selectionState !== "string") {
      return { success: false, pages: [], error: "Missing selection state." };
    }

    const record = await prisma.oAuthState.findUnique({
      where: { state: selectionState },
    });

    if (!record) {
      return { success: false, pages: [], error: "Facebook authorization session not found." };
    }

    if (record.adminId !== admin.id) {
      return { success: false, pages: [], error: "Forbidden: You do not own this authorization session." };
    }

    if (record.consumedAt !== null) {
      return { success: false, pages: [], error: "This authorization session has already been completed." };
    }

    if (record.expiresAt < new Date()) {
      return { success: false, pages: [], error: "Facebook authorization session expired. Please connect again." };
    }

    const metadata = record.metadata as any;
    const rawPages: any[] = metadata?.candidatePages || [];

    // Strip sensitive tokens before returning to client
    const safePages: SafeFacebookPageOption[] = rawPages.map((p) => ({
      id: String(p.id),
      name: p.name,
      category: p.category,
      tasks: Array.isArray(p.tasks) ? p.tasks : [],
      canPublish: Boolean(p.canPublish),
    }));

    return { success: true, pages: safePages };
  } catch (err: any) {
    return { success: false, pages: [], error: err?.message || "Failed to retrieve Facebook Pages." };
  }
}

/**
 * Confirms selection of the official REBX Facebook Page and saves the connection.
 * Verifies that the administrator has publishing permissions (CREATE_CONTENT or MANAGE) on the selected Page.
 */
export async function confirmFacebookPageConnectionAction({
  selectionState,
  selectedPageId,
}: {
  selectionState: string;
  selectedPageId: string;
}): Promise<{
  success: boolean;
  message: string;
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!selectionState || !selectedPageId) {
      return {
        success: false,
        message: "Missing selection state or Page ID.",
      };
    }

    const record = await prisma.oAuthState.findUnique({
      where: { state: selectionState },
    });

    if (!record) {
      return { success: false, message: "Authorization session not found." };
    }

    if (record.adminId !== admin.id) {
      return { success: false, message: "Forbidden: You do not own this authorization session." };
    }

    if (record.consumedAt !== null) {
      return { success: false, message: "This authorization session has already been completed." };
    }

    if (record.expiresAt < new Date()) {
      return { success: false, message: "Authorization session expired. Please connect again." };
    }

    const metadata = record.metadata as any;
    const rawPages: any[] = metadata?.candidatePages || [];
    const selectedPage = rawPages.find((p) => String(p.id) === selectedPageId);

    if (!selectedPage) {
      return { success: false, message: "Selected Facebook Page not found in authorized list." };
    }

    if (!selectedPage.canPublish) {
      return {
        success: false,
        message: `You do not have required publishing permissions (CREATE_CONTENT) on "${selectedPage.name}". Please ask the Page owner to grant content creation permissions.`,
      };
    }

    // Persist verified connection for this administrator
    await prisma.socialMediaAccount.upsert({
      where: {
        connectedByAdminId_platform: {
          connectedByAdminId: admin.id,
          platform: "FACEBOOK",
        },
      },
      create: {
        platform: "FACEBOOK",
        status: "CONNECTED",
        connectedByAdminId: admin.id,
        platformAccountId: selectedPage.id,
        platformAccountName: selectedPage.name,
        platformAccountHandle: selectedPage.category || "Official Facebook Page",
        encryptedAccessToken: selectedPage.encryptedAccessToken,
        tokenExpiresAt: null,
        scopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
        metadata: {
          category: selectedPage.category,
          tasks: selectedPage.tasks,
          tokenType: "page_access_token",
          tokenLifetime: "indefinite_until_revoked",
        },
        connectedAt: new Date(),
      },
      update: {
        status: "CONNECTED",
        platformAccountId: selectedPage.id,
        platformAccountName: selectedPage.name,
        platformAccountHandle: selectedPage.category || "Official Facebook Page",
        encryptedAccessToken: selectedPage.encryptedAccessToken,
        tokenExpiresAt: null,
        scopes: "pages_show_list,pages_read_engagement,pages_manage_posts",
        metadata: {
          category: selectedPage.category,
          tasks: selectedPage.tasks,
          tokenType: "page_access_token",
          tokenLifetime: "indefinite_until_revoked",
        },
        connectedAt: new Date(),
        disconnectedAt: null,
      },
    });

    // Mark state consumed
    await prisma.oAuthState.update({
      where: { id: record.id },
      data: { consumedAt: new Date() },
    });

    revalidatePath("/admin/dashboard/social-accounts");

    return {
      success: true,
      message: `Official Facebook Page "${selectedPage.name}" connected successfully.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to confirm Facebook Page connection.",
      error: err?.message,
    };
  }
}

/**
 * Server action to manually renew an Instagram account token before expiry.
 */
export async function renewInstagramAccountAction(
  accountId: string
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const admin = await requireRole("ADMIN");
    const result = await renewInstagramAccountToken(accountId, admin.id);

    if (!result.success) {
      return {
        success: false,
        message: result.error || "Failed to renew Instagram token.",
        error: result.error,
      };
    }

    revalidatePath("/admin/dashboard/social-accounts");
    return {
      success: true,
      message: "Instagram access token renewed successfully for 60 days.",
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to renew Instagram access token.",
      error: err?.message,
    };
  }
}

/**
 * Server action to mark an account as REVOKED if an invalidation event occurs.
 */
export async function markSocialAccountRevokedAction(
  accountId: string,
  reason: string
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const admin = await requireRole("ADMIN");
    const result = await markSocialAccountRevoked(accountId, admin.id, reason);

    if (!result.success) {
      return {
        success: false,
        message: result.error || "Failed to mark account as revoked.",
        error: result.error,
      };
    }

    revalidatePath("/admin/dashboard/social-accounts");
    return {
      success: true,
      message: "Account marked as REVOKED. Reconnection required.",
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update account status.",
      error: err?.message,
    };
  }
}

/**
 * Retrieves the pending YouTube channel details for the administrator's review.
 * Server action strips all sensitive tokens and returns only safe channel metadata.
 */
export async function getPendingYouTubeChannelAction(
  confirmationState: string
): Promise<{
  success: boolean;
  channel?: SafeYouTubeChannelOption;
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!confirmationState) {
      return { success: false, error: "Missing confirmation state reference." };
    }

    const record = await prisma.oAuthState.findUnique({
      where: { state: confirmationState },
    });

    if (
      !record ||
      record.consumedAt !== null ||
      record.expiresAt < new Date() ||
      record.platform !== "YOUTUBE"
    ) {
      return {
        success: false,
        error: "Invalid, expired, or already consumed channel confirmation reference.",
      };
    }

    if (record.adminId !== admin.id) {
      return {
        success: false,
        error: "Forbidden: Unauthorized to access this YouTube confirmation reference.",
      };
    }

    const meta = (record.metadata as any) || {};
    const channelInfo: YouTubeChannelInfo = meta.channelInfo;

    if (!channelInfo || !channelInfo.channelId) {
      return {
        success: false,
        error: "No pending YouTube channel found in this authorization session.",
      };
    }

    return {
      success: true,
      channel: {
        channelId: channelInfo.channelId,
        title: channelInfo.title,
        customUrl: channelInfo.customUrl,
        description: channelInfo.description,
        thumbnailUrl: channelInfo.thumbnailUrl,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to load pending YouTube channel details.",
    };
  }
}

/**
 * Confirms and saves the official REBX YouTube channel connection.
 * CRITICAL REQUIREMENT: Requires explicit confirmation that this is the official REBX channel.
 * Will not save a CONNECTED record if confirmed is false.
 */
export async function confirmYouTubeChannelConnectionAction({
  confirmationState,
  confirmed,
}: {
  confirmationState: string;
  confirmed: boolean;
}): Promise<{
  success: boolean;
  message: string;
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!confirmed) {
      return {
        success: false,
        message:
          "Confirmation required: You must explicitly confirm that this is the official REBX YouTube channel before connecting.",
        error: "Confirmation required",
      };
    }

    if (!confirmationState) {
      return {
        success: false,
        message: "Missing confirmation state reference.",
        error: "Missing confirmation state",
      };
    }

    const record = await prisma.oAuthState.findUnique({
      where: { state: confirmationState },
    });

    if (
      !record ||
      record.consumedAt !== null ||
      record.expiresAt < new Date() ||
      record.platform !== "YOUTUBE"
    ) {
      return {
        success: false,
        message: "Invalid, expired, or already consumed confirmation reference.",
        error: "Invalid confirmation state",
      };
    }

    if (record.adminId !== admin.id) {
      return {
        success: false,
        message: "Forbidden: Unauthorized to confirm this YouTube channel.",
        error: "Forbidden",
      };
    }

    const meta = (record.metadata as any) || {};
    const channelInfo: YouTubeChannelInfo = meta.channelInfo;

    if (!channelInfo || !meta.encryptedAccessToken) {
      return {
        success: false,
        message: "Channel or token payload missing from authorization session.",
        error: "Missing authorization payload",
      };
    }

    // Decrypt the temporary access token and optional refresh token for persistence
    const accessToken = decryptToken(meta.encryptedAccessToken);
    const refreshToken = meta.encryptedRefreshToken
      ? decryptToken(meta.encryptedRefreshToken)
      : undefined;

    // Persist YouTube connection with admin ownership and refresh token preservation
    await saveYouTubeConnection({
      adminId: admin.id,
      channelInfo,
      accessToken,
      refreshToken,
      expiresInSeconds: meta.expiresInSeconds || 3600,
      scope: meta.scope,
    });

    // Atomically mark confirmation state as consumed and expunge temporary tokens from metadata
    await prisma.oAuthState.update({
      where: { id: record.id },
      data: {
        consumedAt: new Date(),
        metadata: { isConsumed: true },
      },
    });

    revalidatePath("/admin/dashboard/social-accounts");

    return {
      success: true,
      message: `Official REBX YouTube Channel "${channelInfo.title}" connected successfully.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to confirm YouTube channel connection.",
      error: err?.message,
    };
  }
}

/**
 * Cancels a pending YouTube channel confirmation without saving any connection.
 */
export async function cancelYouTubeChannelConnectionAction(
  confirmationState: string
): Promise<{ success: boolean; message: string }> {
  try {
    const admin = await requireRole("ADMIN");
    const record = await prisma.oAuthState.findUnique({
      where: { state: confirmationState },
    });

    if (record && record.adminId === admin.id && record.consumedAt === null) {
      await prisma.oAuthState.update({
        where: { id: record.id },
        data: {
          consumedAt: new Date(),
          metadata: { isCancelled: true },
        },
      });
    }

    revalidatePath("/admin/dashboard/social-accounts");
    return { success: true, message: "YouTube channel connection cancelled." };
  } catch {
    return { success: true, message: "YouTube channel connection cancelled." };
  }
}

/**
 * Server action to renew an expired YouTube access token.
 */
export async function renewYouTubeAccountAction(
  accountId: string
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const admin = await requireRole("ADMIN");
    const result = await renewYouTubeAccountToken(accountId, admin.id);

    if (!result.success) {
      return {
        success: false,
        message: result.error || "Failed to renew YouTube access token.",
        error: result.error,
      };
    }

    revalidatePath("/admin/dashboard/social-accounts");
    return {
      success: true,
      message: "YouTube access token renewed successfully.",
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to renew YouTube access token.",
      error: err?.message,
    };
  }
}

/**
 * Retrieves the pending X account details for the administrator's review.
 * Server action strips all sensitive tokens and returns only safe account metadata.
 */
export async function getPendingXAccountAction(
  confirmationState: string
): Promise<{
  success: boolean;
  account?: SafeXAccountOption;
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!confirmationState) {
      return { success: false, error: "Missing confirmation state reference." };
    }

    const record = await prisma.oAuthState.findUnique({
      where: { state: confirmationState },
    });

    if (
      !record ||
      record.consumedAt !== null ||
      record.expiresAt < new Date() ||
      record.platform !== "X"
    ) {
      return {
        success: false,
        error: "Invalid, expired, or already consumed account confirmation reference.",
      };
    }

    if (record.adminId !== admin.id) {
      return {
        success: false,
        error: "Forbidden: Unauthorized to access this X confirmation reference.",
      };
    }

    const meta = (record.metadata as any) || {};
    const accountInfo: XAccountInfo = meta.accountInfo;

    if (!accountInfo || !accountInfo.id) {
      return {
        success: false,
        error: "No pending X account found in this authorization session.",
      };
    }

    return {
      success: true,
      account: {
        id: accountInfo.id,
        name: accountInfo.name,
        username: accountInfo.username,
        profileImageUrl: accountInfo.profileImageUrl,
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to load pending X account details.",
    };
  }
}

/**
 * Confirms and saves the official REBX X (Twitter) account connection.
 * CRITICAL REQUIREMENT: Requires explicit confirmation that this is the official REBX account.
 * Will not save a CONNECTED record if confirmed is false.
 */
export async function confirmXAccountConnectionAction({
  confirmationState,
  confirmed,
}: {
  confirmationState: string;
  confirmed: boolean;
}): Promise<{
  success: boolean;
  message: string;
  error?: string;
}> {
  try {
    const admin = await requireRole("ADMIN");

    if (!confirmed) {
      return {
        success: false,
        message:
          "Confirmation required: You must explicitly confirm that this is the official REBX X account before connecting.",
        error: "Confirmation required",
      };
    }

    if (!confirmationState) {
      return {
        success: false,
        message: "Missing confirmation state reference.",
        error: "Missing confirmation state",
      };
    }

    const record = await prisma.oAuthState.findUnique({
      where: { state: confirmationState },
    });

    if (
      !record ||
      record.consumedAt !== null ||
      record.expiresAt < new Date() ||
      record.platform !== "X"
    ) {
      return {
        success: false,
        message: "Invalid, expired, or already consumed confirmation reference.",
        error: "Invalid confirmation state",
      };
    }

    if (record.adminId !== admin.id) {
      return {
        success: false,
        message: "Forbidden: Unauthorized to confirm this X account.",
        error: "Forbidden",
      };
    }

    const meta = (record.metadata as any) || {};
    const accountInfo: XAccountInfo = meta.accountInfo;

    if (!accountInfo || !meta.encryptedAccessToken) {
      return {
        success: false,
        message: "Account or token payload missing from authorization session.",
        error: "Missing authorization payload",
      };
    }

    // Decrypt the temporary access token and optional refresh token for persistence
    const accessToken = decryptToken(meta.encryptedAccessToken);
    const refreshToken = meta.encryptedRefreshToken
      ? decryptToken(meta.encryptedRefreshToken)
      : undefined;

    // Persist X connection with admin ownership and refresh token preservation
    await saveXConnection({
      adminId: admin.id,
      accountInfo,
      accessToken,
      refreshToken,
      expiresInSeconds: meta.expiresInSeconds || 7200,
      scope: meta.scope,
    });

    // Atomically mark confirmation state as consumed and expunge temporary tokens from metadata
    await prisma.oAuthState.update({
      where: { id: record.id },
      data: {
        consumedAt: new Date(),
        metadata: { isConsumed: true },
      },
    });

    revalidatePath("/admin/dashboard/social-accounts");

    return {
      success: true,
      message: `Official REBX X Account "${accountInfo.name}" (@${accountInfo.username}) connected successfully.`,
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to confirm X account connection.",
      error: err?.message,
    };
  }
}

/**
 * Cancels a pending X account confirmation without saving any connection.
 */
export async function cancelXAccountConnectionAction(
  confirmationState: string
): Promise<{ success: boolean; message: string }> {
  try {
    const admin = await requireRole("ADMIN");
    const record = await prisma.oAuthState.findUnique({
      where: { state: confirmationState },
    });

    if (record && record.adminId === admin.id && record.consumedAt === null) {
      await prisma.oAuthState.update({
        where: { id: record.id },
        data: {
          consumedAt: new Date(),
          metadata: { isCancelled: true },
        },
      });
    }

    revalidatePath("/admin/dashboard/social-accounts");
    return { success: true, message: "X account connection cancelled." };
  } catch {
    return { success: true, message: "X account connection cancelled." };
  }
}

/**
 * Server action to renew an expired X access token.
 */
export async function renewXAccountAction(
  accountId: string
): Promise<{ success: boolean; message: string; error?: string }> {
  try {
    const admin = await requireRole("ADMIN");
    const result = await renewXAccountToken(accountId, admin.id);

    if (!result.success) {
      return {
        success: false,
        message: result.error || "Failed to renew X access token.",
        error: result.error,
      };
    }

    revalidatePath("/admin/dashboard/social-accounts");
    return {
      success: true,
      message: "X access token renewed successfully.",
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to renew X access token.",
      error: err?.message,
    };
  }
}
