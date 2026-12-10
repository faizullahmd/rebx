import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock NextAuth and Next.js cache
vi.mock("@/auth", () => ({
  auth: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

let mockActiveAdmin = {
  id: 42,
  role: "ADMIN",
  name: "Admin Alice",
  email: "alice@rebx.app",
};

vi.mock("@/lib/session", () => ({
  requireUser: vi.fn(async () => mockActiveAdmin),
  requireRole: vi.fn(async (role: string) => {
    if (mockActiveAdmin.role !== role) throw new Error("Unauthorized role");
    return mockActiveAdmin;
  }),
}));

import { prisma } from "@/lib/prisma";
import {
  createOAuthState,
  validateAndConsumeOAuthState,
} from "@/lib/security/oauth-state";
import {
  getGoogleConfig,
  isGoogleConfigured,
  assertGoogleConfigured,
  buildYouTubeAuthUrl,
  exchangeYouTubeCode,
  getYouTubeChannelDetails,
  saveYouTubeConnection,
  refreshYouTubeAccessToken,
  YOUTUBE_SCOPES,
} from "@/lib/security/google-oauth";
import {
  isSocialAccountTokenExpired,
  sanitizeSocialAccount,
  renewYouTubeAccountToken,
} from "@/lib/data/social-accounts";
import {
  initiateSocialAccountConnectionAction,
  getPendingYouTubeChannelAction,
  confirmYouTubeChannelConnectionAction,
  cancelYouTubeChannelConnectionAction,
  disconnectSocialAccountAction,
  renewYouTubeAccountAction,
} from "@/lib/actions/social-accounts";
import { decryptToken, encryptToken } from "@/lib/security/encryption";

describe("YouTube OAuth Architecture (Phase 2B – Step 1)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    mockActiveAdmin = {
      id: 42,
      role: "ADMIN",
      name: "Admin Alice",
      email: "alice@rebx.app",
    };
    process.env.GOOGLE_CLIENT_ID = "test_google_client_id.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "test_google_client_secret";
    process.env.GOOGLE_YOUTUBE_REDIRECT_URI = "http://localhost:3000/api/admin/social/youtube/callback";
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  /* ------------------------------------------------------------------
   * 1. YouTube Connect & Missing Credentials Guardrails
   * ------------------------------------------------------------------ */
  describe("YouTube Connect & Configuration Guardrails", () => {
    it("1. YouTube Connect starts the correct OAuth flow when credentials are configured", async () => {
      const res = await initiateSocialAccountConnectionAction("YOUTUBE");
      expect(res.success).toBe(true);
      expect(res.platform).toBe("YOUTUBE");
      expect(res.redirectUrl).toBe("/api/admin/social/youtube/start");
    });

    it("2. Missing Google credentials produce a clear error without pretending success", async () => {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;

      expect(isGoogleConfigured()).toBe(false);
      expect(() => assertGoogleConfigured()).toThrow(
        /Google OAuth credentials not configured/i
      );

      const res = await initiateSocialAccountConnectionAction("YOUTUBE");
      expect(res.success).toBe(false);
      expect(res.isConfigured).toBe(false);
      expect(res.message).toContain("Google OAuth credentials not configured");
    });

    it("builds the correct YouTube authorization URL with offline access and prompt=consent", () => {
      const state = "test_state_123";
      const authUrl = buildYouTubeAuthUrl(state, true);
      const url = new URL(authUrl);

      expect(url.origin).toBe("https://accounts.google.com");
      expect(url.pathname).toBe("/o/oauth2/v2/auth");
      expect(url.searchParams.get("client_id")).toBe(process.env.GOOGLE_CLIENT_ID);
      expect(url.searchParams.get("redirect_uri")).toBe(process.env.GOOGLE_YOUTUBE_REDIRECT_URI);
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("access_type")).toBe("offline");
      expect(url.searchParams.get("prompt")).toBe("consent");
      expect(url.searchParams.get("include_granted_scopes")).toBe("true");
      expect(url.searchParams.get("state")).toBe(state);
      expect(url.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/youtube.upload");
      expect(url.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/youtube.readonly");
    });
  });

  /* ------------------------------------------------------------------
   * 2. OAuth State Security Lifecycle
   * ------------------------------------------------------------------ */
  describe("OAuth State Security Lifecycle", () => {
    it("3. OAuth state is generated securely with 32 bytes entropy bound to admin and platform", async () => {
      let createdData: any = null;
      vi.spyOn(prisma.oAuthState, "create").mockImplementationOnce(((args: any) => {
        createdData = args.data;
        return Promise.resolve({ id: "state_id_1", ...args.data });
      }) as any);

      const state = await createOAuthState({
        adminId: 42,
        platform: "YOUTUBE",
        redirectUri: "http://localhost:3000/api/admin/social/youtube/callback",
      });

      expect(state).toHaveLength(64); // 32 bytes hex
      expect(createdData).toBeDefined();
      expect(createdData.adminId).toBe(42);
      expect(createdData.platform).toBe("YOUTUBE");
      expect(createdData.consumedAt).toBeUndefined();
    });

    it("4. Expired state is rejected", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_1",
        state: "expired_state",
        platform: "YOUTUBE",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() - 1000), // Expired
        consumedAt: null,
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "expired_state",
          adminId: 42,
          platform: "YOUTUBE",
        })
      ).rejects.toThrow(/OAuth state has expired/i);
    });

    it("5. Reused state is rejected (Replay Protection)", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_2",
        state: "reused_state",
        platform: "YOUTUBE",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: new Date(Date.now() - 5000), // Already consumed
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "reused_state",
          adminId: 42,
          platform: "YOUTUBE",
        })
      ).rejects.toThrow(/already been consumed/i);
    });

    it("6. Wrong administrator is rejected (Cross-Admin Protection)", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_3",
        state: "valid_state_admin_42",
        platform: "YOUTUBE",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "valid_state_admin_42",
          adminId: 99, // Different administrator
          platform: "YOUTUBE",
        })
      ).rejects.toThrow(/Cross-administrator OAuth authorization rejected/i);
    });

    it("7. Wrong platform is rejected (Platform Mix-up Protection)", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_4",
        state: "fb_state",
        platform: "FACEBOOK",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "fb_state",
          adminId: 42,
          platform: "YOUTUBE",
        })
      ).rejects.toThrow(/OAuth state platform mismatch/i);
    });
  });

  /* ------------------------------------------------------------------
   * 3. Code Exchange & Channel Identity Retrieval
   * ------------------------------------------------------------------ */
  describe("Code Exchange & Channel Identity Retrieval", () => {
    it("8. Authorization code exchange works using mocked Google responses", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "google_access_token_123",
          refresh_token: "google_refresh_token_456",
          expires_in: 3600,
          token_type: "Bearer",
          scope: YOUTUBE_SCOPES,
        }),
      } as any);

      const result = await exchangeYouTubeCode("mock_code_abc");
      expect(result.accessToken).toBe("google_access_token_123");
      expect(result.refreshToken).toBe("google_refresh_token_456");
      expect(result.expiresInSeconds).toBe(3600);
    });

    it("9. Channel identity is retrieved correctly from YouTube Data API", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              id: "UC_REBX_OFFICIAL_123",
              snippet: {
                title: "REBX Real Estate Official",
                customUrl: "@rebxofficial",
                description: "Official real estate promotional channel",
                thumbnails: {
                  medium: { url: "https://yt3.ggpht.com/channel_thumbnail.jpg" },
                },
              },
            },
          ],
        }),
      } as any);

      const channel = await getYouTubeChannelDetails("valid_yt_token");
      expect(channel.channelId).toBe("UC_REBX_OFFICIAL_123");
      expect(channel.title).toBe("REBX Real Estate Official");
      expect(channel.customUrl).toBe("@rebxofficial");
      expect(channel.thumbnailUrl).toBe("https://yt3.ggpht.com/channel_thumbnail.jpg");
    });

    it("10. Missing channel causes failure with clear error", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [], // No channel for this Google account
        }),
      } as any);

      await expect(getYouTubeChannelDetails("empty_yt_token")).rejects.toThrow(
        /No YouTube channel found for this Google account/i
      );
    });
  });

  /* ------------------------------------------------------------------
   * 4. Confirmation Flow & Token Encryption Persistence
   * ------------------------------------------------------------------ */
  describe("Official REBX Channel Confirmation & Secure Token Storage", () => {
    it("11. Official REBX channel confirmation is strictly required (rejects unconfirmed)", async () => {
      const res = await confirmYouTubeChannelConnectionAction({
        confirmationState: "pending_state_ref",
        confirmed: false, // User did not confirm
      });

      expect(res.success).toBe(false);
      expect(res.message).toContain("Confirmation required");
    });

    it("12. Tokens are encrypted with AES-256-GCM before database storage", async () => {
      let savedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce(null);
      vi.spyOn(prisma.socialMediaAccount, "upsert").mockImplementationOnce(((args: any) => {
        savedData = args.create;
        return Promise.resolve({ id: "yt_acc_1", ...args.create });
      }) as any);

      const rawAccessToken = "raw_yt_access_token_xyz";
      const rawRefreshToken = "raw_yt_refresh_token_xyz";

      await saveYouTubeConnection({
        adminId: 42,
        channelInfo: {
          channelId: "UC_REBX_OFFICIAL_123",
          title: "REBX Official",
          customUrl: "@rebx",
        },
        accessToken: rawAccessToken,
        refreshToken: rawRefreshToken,
        expiresInSeconds: 3600,
      });

      expect(savedData.encryptedAccessToken).not.toBe(rawAccessToken);
      expect(savedData.encryptedAccessToken.startsWith("v1:")).toBe(true);
      expect(savedData.encryptedRefreshToken).not.toBe(rawRefreshToken);
      expect(savedData.encryptedRefreshToken.startsWith("v1:")).toBe(true);

      // Verify decryptability
      expect(decryptToken(savedData.encryptedAccessToken)).toBe(rawAccessToken);
      expect(decryptToken(savedData.encryptedRefreshToken)).toBe(rawRefreshToken);
    });

    it("13. Tokens are not exposed to frontend responses (sanitized DTOs)", async () => {
      const rawAccount = {
        id: "yt_acc_1",
        platform: "YOUTUBE" as const,
        status: "CONNECTED" as const,
        connectedByAdminId: 42,
        platformAccountId: "UC_REBX_OFFICIAL_123",
        platformAccountName: "REBX Official",
        platformAccountHandle: "@rebx",
        encryptedAccessToken: encryptToken("secret_token"),
        encryptedRefreshToken: encryptToken("secret_refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600000),
        scopes: YOUTUBE_SCOPES,
        metadata: { customUrl: "@rebx" },
        connectedAt: new Date(),
        disconnectedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const safeDto = sanitizeSocialAccount(rawAccount as any, 42);
      expect((safeDto as any).encryptedAccessToken).toBeUndefined();
      expect((safeDto as any).encryptedRefreshToken).toBeUndefined();
      expect(safeDto.platformAccountName).toBe("REBX Official");
      expect(safeDto.isOwner).toBe(true);

      // Verify pending channel action also returns only safe channel metadata
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_pending",
        state: "pending_yt_state",
        platform: "YOUTUBE",
        adminId: 42,
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
        metadata: {
          channelInfo: {
            channelId: "UC_REBX_123",
            title: "REBX Real Estate",
            customUrl: "@rebx",
          },
          encryptedAccessToken: "AES256GCM:secret",
          encryptedRefreshToken: "AES256GCM:secret_refresh",
        },
      } as any);

      const pendingRes = await getPendingYouTubeChannelAction("pending_yt_state");
      expect(pendingRes.success).toBe(true);
      expect(pendingRes.channel?.title).toBe("REBX Real Estate");
      expect((pendingRes as any).encryptedAccessToken).toBeUndefined();
      expect((pendingRes as any).channel?.encryptedAccessToken).toBeUndefined();
    });

    it("14. Existing refresh token is preserved when Google omits a new one on reconnection", async () => {
      const existingEncryptedRefreshToken = encryptToken("existing_valid_google_refresh_token");

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "existing_yt_acc",
        platform: "YOUTUBE",
        connectedByAdminId: 42,
        encryptedRefreshToken: existingEncryptedRefreshToken,
      } as any);

      let savedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "upsert").mockImplementationOnce(((args: any) => {
        savedData = args.create;
        return Promise.resolve({ id: "existing_yt_acc", ...args.create });
      }) as any);

      // Google returns a new access token but NO refresh token
      await saveYouTubeConnection({
        adminId: 42,
        channelInfo: {
          channelId: "UC_REBX_123",
          title: "REBX Official",
        },
        accessToken: "new_access_token",
        refreshToken: undefined, // Google omitted refresh token
        expiresInSeconds: 3600,
      });

      expect(savedData.encryptedRefreshToken).toBe(existingEncryptedRefreshToken);
      expect(decryptToken(savedData.encryptedRefreshToken)).toBe("existing_valid_google_refresh_token");
    });
  });

  /* ------------------------------------------------------------------
   * 5. Token Refresh & Multi-Admin Ownership
   * ------------------------------------------------------------------ */
  describe("Token Refresh & Administrator Ownership", () => {
    it("15. Token refresh works with mocked Google responses and updates DB", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "refreshed_google_access_token_789",
          expires_in: 3600,
          token_type: "Bearer",
        }),
      } as any);

      const result = await refreshYouTubeAccessToken("valid_google_refresh_token");
      expect(result.accessToken).toBe("refreshed_google_access_token_789");
      expect(result.expiresInSeconds).toBe(3600);

      // Verify DB renewal function
      const existingRefreshToken = encryptToken("valid_google_refresh_token");
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "yt_acc_refresh",
        platform: "YOUTUBE",
        status: "CONNECTED",
        connectedByAdminId: 42,
        encryptedRefreshToken: existingRefreshToken,
        tokenExpiresAt: new Date(Date.now() - 1000), // Expired
      } as any);

      let updatedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "update").mockImplementationOnce(((args: any) => {
        updatedData = args.data;
        return Promise.resolve({
          id: "yt_acc_refresh",
          platform: "YOUTUBE",
          status: "CONNECTED",
          connectedByAdminId: 42,
          platformAccountId: "UC_123",
          platformAccountName: "REBX",
          scopes: YOUTUBE_SCOPES,
          ...args.data,
        });
      }) as any);

      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "second_refreshed_token",
          expires_in: 3600,
        }),
      } as any);

      const renewalRes = await renewYouTubeAccountToken("yt_acc_refresh", 42);
      expect(renewalRes.success).toBe(true);
      expect(updatedData).toBeDefined();
      expect(decryptToken(updatedData.encryptedAccessToken)).toBe("second_refreshed_token");
      // Existing refresh token preserved
      expect(updatedData.encryptedRefreshToken).toBe(existingRefreshToken);
    });

    it("16. Invalid refresh token (invalid_grant) is handled correctly and marks status REVOKED", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        }),
      } as any);

      await expect(
        refreshYouTubeAccessToken("revoked_refresh_token")
      ).rejects.toThrow(/Reauthorization is required/i);

      // Verify database status transition
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "yt_acc_revoked",
        platform: "YOUTUBE",
        status: "CONNECTED",
        connectedByAdminId: 42,
        encryptedRefreshToken: encryptToken("revoked_token"),
      } as any);

      let updatedStatus: any = null;
      vi.spyOn(prisma.socialMediaAccount, "update").mockImplementationOnce(((args: any) => {
        updatedStatus = args.data.status;
        return Promise.resolve({ id: "yt_acc_revoked", ...args.data });
      }) as any);

      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: "invalid_grant",
          error_description: "Token revoked by user.",
        }),
      } as any);

      const res = await renewYouTubeAccountToken("yt_acc_revoked", 42);
      expect(res.success).toBe(false);
      expect(updatedStatus).toBe("REVOKED");
    });

    it("17. Other administrators cannot disconnect or use the YouTube connection", async () => {
      // Mock account owned by Admin 42
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue({
        id: "yt_acc_owner_42",
        platform: "YOUTUBE",
        status: "CONNECTED",
        connectedByAdminId: 42,
      } as any);

      // Attacker is Admin 99
      mockActiveAdmin = {
        id: 99,
        role: "ADMIN",
        name: "Admin Attacker",
        email: "attacker@rebx.app",
      };

      const disconnectRes = await disconnectSocialAccountAction("yt_acc_owner_42");
      expect(disconnectRes.success).toBe(false);
      expect(disconnectRes.message).toContain("Forbidden");

      const renewRes = await renewYouTubeAccountToken("yt_acc_owner_42", 99);
      expect(renewRes.success).toBe(false);
      expect(renewRes.error).toContain("Unauthorized");
    });

    it("18. Existing Instagram and Facebook connections and actions continue working unchanged", async () => {
      // Initiate Meta connections still work cleanly
      process.env.META_APP_ID = "test_meta_app_id";
      process.env.META_APP_SECRET = "test_meta_app_secret";

      const igRes = await initiateSocialAccountConnectionAction("INSTAGRAM");
      expect(igRes.success).toBe(true);
      expect(igRes.redirectUrl).toBe("/api/admin/social/meta/instagram/start");

      const fbRes = await initiateSocialAccountConnectionAction("FACEBOOK");
      expect(fbRes.success).toBe(true);
      expect(fbRes.redirectUrl).toBe("/api/admin/social/meta/facebook/start");

      // X is implemented in Phase 2B Step 2
      const xRes = await initiateSocialAccountConnectionAction("X");
      if (xRes.success) {
        expect(xRes.redirectUrl).toBe("/api/admin/social/x/start");
      } else {
        expect(xRes.isConfigured).toBe(false);
      }
    });
  });
});
