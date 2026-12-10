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
  DEFAULT_META_GRAPH_API_VERSION,
  getMetaConfig,
  isMetaConfigured,
  buildInstagramAuthUrl,
  buildFacebookAuthUrl,
  exchangeInstagramCode,
  exchangeInstagramLongLivedToken,
  refreshInstagramLongLivedToken,
  getInstagramAccountDetails,
  saveInstagramConnection,
  exchangeFacebookCode,
  exchangeFacebookLongLivedUserToken,
  getFacebookManageablePages,
  saveFacebookPageConnection,
  inspectMetaTokenValidity,
} from "@/lib/security/meta-oauth";
import {
  isSocialAccountTokenExpired,
  sanitizeSocialAccount,
  renewInstagramAccountToken,
  markSocialAccountRevoked,
} from "@/lib/data/social-accounts";
import {
  initiateSocialAccountConnectionAction,
  getPendingFacebookPagesAction,
  confirmFacebookPageConnectionAction,
  disconnectSocialAccountAction,
  renewInstagramAccountAction,
  markSocialAccountRevokedAction,
} from "@/lib/actions/social-accounts";
import { decryptToken, encryptToken } from "@/lib/security/encryption";

describe("Meta OAuth Architecture (Phase 2 – Step 2A: Instagram & Facebook)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = {
      ...originalEnv,
      META_APP_ID: "mock_meta_app_12345",
      META_APP_SECRET: "mock_meta_secret_67890",
      META_INSTAGRAM_REDIRECT_URI: "http://localhost:3000/api/admin/social/meta/instagram/callback",
      META_FACEBOOK_REDIRECT_URI: "http://localhost:3000/api/admin/social/meta/facebook/callback",
      META_GRAPH_API_VERSION: "v21.0",
    };
    delete process.env.META_INSTAGRAM_APP_ID;
    delete process.env.META_INSTAGRAM_APP_SECRET;
    mockActiveAdmin = {
      id: 42,
      role: "ADMIN",
      name: "Admin Alice",
      email: "alice@rebx.app",
    };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  /* ------------------------------------------------------------------
   * 1. OAuth State Generation & Security
   * ------------------------------------------------------------------ */
  describe("OAuth State Security Lifecycle", () => {
    it("generates a 64-character (32-byte) cryptographically secure random state", async () => {
      const createSpy = vi.spyOn(prisma.oAuthState, "create").mockResolvedValueOnce({
        id: "state_1",
        state: "mock_state_64_hex_chars",
        platform: "INSTAGRAM",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        metadata: null,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        consumedAt: null,
        createdAt: new Date(),
      } as any);

      const state = await createOAuthState({
        adminId: 42,
        platform: "INSTAGRAM",
        redirectUri: "http://localhost:3000/callback",
      });

      expect(state).toHaveLength(64); // 32 bytes hex
      expect(createSpy).toHaveBeenCalledWith({
        data: expect.objectContaining({
          adminId: 42,
          platform: "INSTAGRAM",
        }),
      });
    });

    it("rejects invalid, unknown or altered OAuth states (CSRF Protection)", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce(null);

      await expect(
        validateAndConsumeOAuthState({
          state: "tampered_or_forged_state",
          adminId: 42,
          platform: "INSTAGRAM",
        })
      ).rejects.toThrow(/CSRF validation failed/);
    });

    it("rejects expired OAuth states", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_expired",
        state: "expired_state",
        platform: "INSTAGRAM",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() - 10000), // Expired in the past
        consumedAt: null,
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "expired_state",
          adminId: 42,
          platform: "INSTAGRAM",
        })
      ).rejects.toThrow(/OAuth state has expired/);
    });

    it("rejects reused OAuth states (Replay Protection)", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_reused",
        state: "already_consumed_state",
        platform: "INSTAGRAM",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 100000),
        consumedAt: new Date(Date.now() - 5000), // Already consumed
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "already_consumed_state",
          adminId: 42,
          platform: "INSTAGRAM",
        })
      ).rejects.toThrow(/Replay attempt detected/);
    });

    it("rejects cross-administrator OAuth state completion", async () => {
      // Created by Admin 42, but callback completed by Admin 99
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_admin_42",
        state: "valid_state_for_admin_42",
        platform: "INSTAGRAM",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 100000),
        consumedAt: null,
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "valid_state_for_admin_42",
          adminId: 99, // Different admin
          platform: "INSTAGRAM",
        })
      ).rejects.toThrow(/Cross-administrator OAuth authorization rejected/);
    });

    it("rejects platform mismatch on state validation", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_ig",
        state: "ig_state",
        platform: "INSTAGRAM",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 100000),
        consumedAt: null,
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "ig_state",
          adminId: 42,
          platform: "FACEBOOK", // Mismatch
        })
      ).rejects.toThrow(/OAuth state platform mismatch/);
    });
  });

  /* ------------------------------------------------------------------
   * 2. Instagram OAuth Flow
   * ------------------------------------------------------------------ */
  describe("Instagram Professional Account OAuth Flow", () => {
    it("builds correct Instagram authorization URL with documented scopes", () => {
      const url = buildInstagramAuthUrl("test_state_123");
      const parsed = new URL(url);

      expect(parsed.origin).toBe("https://www.instagram.com");
      expect(parsed.pathname).toBe("/oauth/authorize");
      expect(parsed.searchParams.get("client_id")).toBe("mock_meta_app_12345");
      expect(parsed.searchParams.get("state")).toBe("test_state_123");
      expect(parsed.searchParams.get("scope")).toContain("instagram_business_basic");
      expect(parsed.searchParams.get("scope")).toContain("instagram_business_content_publish");
    });

    it("uses META_INSTAGRAM_APP_ID and META_INSTAGRAM_APP_SECRET when configured without affecting Facebook", async () => {
      process.env.META_INSTAGRAM_APP_ID = "ig_app_override_999";
      process.env.META_INSTAGRAM_APP_SECRET = "ig_secret_override_999";
      try {
        const igUrl = new URL(buildInstagramAuthUrl("state_ig"));
        expect(igUrl.searchParams.get("client_id")).toBe("ig_app_override_999");

        const fbUrl = new URL(buildFacebookAuthUrl("state_fb"));
        expect(fbUrl.searchParams.get("client_id")).toBe("mock_meta_app_12345");

        global.fetch = vi.fn().mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            access_token: "short_ig_override",
            user_id: 987654321,
          }),
        } as any);

        await exchangeInstagramCode("code_override");
        const fetchCall = vi.mocked(global.fetch).mock.calls[0];
        const bodyParams = new URLSearchParams(String(fetchCall[1]?.body));
        expect(bodyParams.get("client_id")).toBe("ig_app_override_999");
        expect(bodyParams.get("client_secret")).toBe("ig_secret_override_999");
      } finally {
        delete process.env.META_INSTAGRAM_APP_ID;
        delete process.env.META_INSTAGRAM_APP_SECRET;
      }
    });

    it("exchanges authorization code for short-lived token", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "short_lived_ig_token_abc",
          user_id: 1784140001234,
        }),
      } as any);

      const res = await exchangeInstagramCode("valid_code_123");
      expect(res.shortLivedToken).toBe("short_lived_ig_token_abc");
      expect(res.userId).toBe("1784140001234");
    });

    it("rejects invalid authorization code from Instagram", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({
          error_message: "This authorization code has been used or expired.",
        }),
      } as any);

      await expect(exchangeInstagramCode("bad_code")).rejects.toThrow(
        /This authorization code has been used or expired/
      );
    });

    it("exchanges short-lived token for long-lived (60 days) token", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "long_lived_ig_token_xyz",
          token_type: "bearer",
          expires_in: 5184000,
        }),
      } as any);

      const res = await exchangeInstagramLongLivedToken("short_token");
      expect(res.longLivedToken).toBe("long_lived_ig_token_xyz");
      expect(res.expiresInSeconds).toBe(5184000);
    });

    it("accepts Business and Creator accounts and verifies details", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user_id: "1784140001234",
          username: "rebx.official",
          name: "REBX Real Estate",
          account_type: "BUSINESS",
        }),
      } as any);

      const info = await getInstagramAccountDetails("long_token");
      expect(info.accountType).toBe("BUSINESS");
      expect(info.username).toBe("rebx.official");
    });

    it("rejects personal Instagram accounts (requires Professional account)", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user_id: "1784140005678",
          username: "personal_user",
          account_type: "PERSONAL",
        }),
      } as any);

      await expect(getInstagramAccountDetails("long_token")).rejects.toThrow(
        /Only Instagram Professional \(Business or Creator\) accounts are supported/
      );
    });

    it("saves Instagram connection with AES-256-GCM encrypted token and admin ownership", async () => {
      let savedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "upsert").mockImplementationOnce(((args: any) => {
        savedData = args.create;
        return Promise.resolve({ id: "ig_conn_1", ...args.create });
      }) as any);

      const rawToken = "super_confidential_ig_access_token_12345";
      await saveInstagramConnection({
        adminId: 42,
        accountInfo: {
          userId: "1784140001234",
          username: "rebx.official",
          name: "REBX Official",
          accountType: "BUSINESS",
        },
        token: rawToken,
        expiresInSeconds: 5184000,
      });

      expect(savedData).toBeDefined();
      expect(savedData.connectedByAdminId).toBe(42);
      expect(savedData.platform).toBe("INSTAGRAM");
      expect(savedData.platformAccountHandle).toBe("@rebx.official");

      // Verify token is encrypted in database
      expect(savedData.encryptedAccessToken).not.toBe(rawToken);
      expect(savedData.encryptedAccessToken.startsWith("v1:")).toBe(true);

      // Verify it decrypts back accurately
      const decrypted = decryptToken(savedData.encryptedAccessToken);
      expect(decrypted).toBe(rawToken);
    });
  });

  /* ------------------------------------------------------------------
   * 3. Facebook OAuth & Page Selection Flow
   * ------------------------------------------------------------------ */
  describe("Facebook Page OAuth Flow & Permission Verification", () => {
    it("builds correct Facebook Login URL with Page scopes", () => {
      const url = buildFacebookAuthUrl("fb_state_456");
      const parsed = new URL(url);

      expect(parsed.origin).toBe("https://www.facebook.com");
      expect(parsed.searchParams.get("client_id")).toBe("mock_meta_app_12345");
      expect(parsed.searchParams.get("state")).toBe("fb_state_456");
      expect(parsed.searchParams.get("scope")).toContain("pages_manage_posts");
      expect(parsed.searchParams.get("scope")).toContain("pages_show_list");
    });

    it("retrieves Facebook Pages and evaluates publishing tasks (CREATE_CONTENT)", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [
            {
              id: "page_rebx_official",
              name: "REBX Official Page",
              category: "Real Estate Company",
              access_token: "page_token_1",
              tasks: ["CREATE_CONTENT", "MANAGE", "MODERATE"],
            },
            {
              id: "page_viewer_only",
              name: "Restricted View Page",
              category: "Community",
              access_token: "page_token_2",
              tasks: ["ANALYZE"], // Missing CREATE_CONTENT
            },
          ],
        }),
      } as any);

      const pages = await getFacebookManageablePages("user_token");
      expect(pages).toHaveLength(2);

      const rebxPage = pages.find((p) => p.id === "page_rebx_official");
      expect(rebxPage?.canPublish).toBe(true);

      const restrictedPage = pages.find((p) => p.id === "page_viewer_only");
      expect(restrictedPage?.canPublish).toBe(false);
    });

    it("getPendingFacebookPagesAction strips sensitive tokens before sending to client", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_selection_1",
        state: "fb_select_state_xyz",
        platform: "FACEBOOK",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
        metadata: {
          isPendingPageSelection: true,
          candidatePages: [
            {
              id: "page_rebx",
              name: "Official REBX Page",
              category: "Real Estate",
              tasks: ["CREATE_CONTENT"],
              canPublish: true,
              encryptedAccessToken: "v1:encrypted_page_token_secret",
            },
          ],
        },
      } as any);

      const res = await getPendingFacebookPagesAction("fb_select_state_xyz");
      expect(res.success).toBe(true);
      expect(res.pages).toHaveLength(1);

      const page = res.pages[0];
      expect(page.id).toBe("page_rebx");
      expect(page.canPublish).toBe(true);

      // Verify no tokens leaked in safe DTO
      expect((page as any).encryptedAccessToken).toBeUndefined();
      expect((page as any).accessToken).toBeUndefined();
    });

    it("confirmFacebookPageConnectionAction rejects Page without publishing permissions", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_selection_2",
        state: "fb_select_state_noperm",
        platform: "FACEBOOK",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
        metadata: {
          candidatePages: [
            {
              id: "page_no_publish",
              name: "Read-Only Page",
              category: "Community",
              tasks: ["ANALYZE"],
              canPublish: false,
              encryptedAccessToken: "v1:encrypted_token",
            },
          ],
        },
      } as any);

      const res = await confirmFacebookPageConnectionAction({
        selectionState: "fb_select_state_noperm",
        selectedPageId: "page_no_publish",
      });

      expect(res.success).toBe(false);
      expect(res.message).toContain("publishing permissions");
    });

    it("confirmFacebookPageConnectionAction saves Page and marks state consumed", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_selection_3",
        state: "fb_select_state_success",
        platform: "FACEBOOK",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
        metadata: {
          candidatePages: [
            {
              id: "page_official_rebx",
              name: "Official REBX Real Estate",
              category: "Real Estate Company",
              tasks: ["CREATE_CONTENT", "MANAGE"],
              canPublish: true,
              encryptedAccessToken: "v1:encrypted_page_token_abc",
            },
          ],
        },
      } as any);

      const upsertSpy = vi
        .spyOn(prisma.socialMediaAccount, "upsert")
        .mockResolvedValueOnce({ id: "fb_acc_1" } as any);

      const updateStateSpy = vi
        .spyOn(prisma.oAuthState, "update")
        .mockResolvedValueOnce({} as any);

      const res = await confirmFacebookPageConnectionAction({
        selectionState: "fb_select_state_success",
        selectedPageId: "page_official_rebx",
      });

      expect(res.success).toBe(true);
      expect(res.message).toContain("Official Facebook Page");

      // Verify connection saved for admin 42
      expect(upsertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            connectedByAdminId_platform: {
              connectedByAdminId: 42,
              platform: "FACEBOOK",
            },
          },
        })
      );

      // Verify state was marked consumed
      expect(updateStateSpy).toHaveBeenCalledWith({
        where: { id: "state_selection_3" },
        data: expect.objectContaining({ consumedAt: expect.any(Date) }),
      });
    });
  });

  /* ------------------------------------------------------------------
   * 4. Multi-Admin & Configuration Safeguards
   * ------------------------------------------------------------------ */
  describe("Multi-Administrator & Configuration Guardrails", () => {
    it("reports missing Meta credentials cleanly without pretending success", async () => {
      delete process.env.META_APP_ID;
      delete process.env.META_APP_SECRET;

      const resIg = await initiateSocialAccountConnectionAction("INSTAGRAM");
      expect(resIg.success).toBe(false);
      expect(resIg.isConfigured).toBe(false);
      expect(resIg.message).toContain("Meta developer credentials not configured");

      const resFb = await initiateSocialAccountConnectionAction("FACEBOOK");
      expect(resFb.success).toBe(false);
      expect(resFb.isConfigured).toBe(false);
      expect(resFb.message).toContain("Meta developer credentials not configured");
    });

    it("returns correct redirect start URL when credentials are configured", async () => {
      const resIg = await initiateSocialAccountConnectionAction("INSTAGRAM");
      expect(resIg.success).toBe(true);
      expect(resIg.redirectUrl).toBe("/api/admin/social/meta/instagram/start");

      const resFb = await initiateSocialAccountConnectionAction("FACEBOOK");
      expect(resFb.success).toBe(true);
      expect(resFb.redirectUrl).toBe("/api/admin/social/meta/facebook/start");
    });

    it("initiates YouTube and X OAuth in Phase 2B", async () => {
      // In Phase 2B Step 1, YouTube OAuth is implemented
      const resYt = await initiateSocialAccountConnectionAction("YOUTUBE");
      if (resYt.success) {
        expect(resYt.redirectUrl).toBe("/api/admin/social/youtube/start");
      } else {
        expect(resYt.isConfigured).toBe(false);
        expect(resYt.message).toContain("Google");
      }

      // In Phase 2B Step 2, X OAuth is implemented
      const resX = await initiateSocialAccountConnectionAction("X");
      if (resX.success) {
        expect(resX.redirectUrl).toBe("/api/admin/social/x/start");
      } else {
        expect(resX.isConfigured).toBe(false);
        expect(resX.message).toContain("X (Twitter)");
      }
    });
  });

  /* ------------------------------------------------------------------
   * 5. Token Expiry, Renewal & Graph API Central Configuration
   * ------------------------------------------------------------------ */
  describe("Token Expiry, Renewal & Central API Versioning", () => {
    it("uses centralized Meta Graph API version defaulting to latest stable (v27.0)", () => {
      expect(DEFAULT_META_GRAPH_API_VERSION).toBe("v27.0");
      delete process.env.META_GRAPH_API_VERSION;

      const config = getMetaConfig();
      expect(config.graphApiVersion).toBe("v27.0");
    });

    it("refreshes active long-lived Instagram token for another 60 days", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "refreshed_long_lived_ig_token_999",
          token_type: "bearer",
          expires_in: 5184000,
        }),
      } as any);

      const res = await refreshInstagramLongLivedToken("current_valid_token");
      expect(res.refreshedToken).toBe("refreshed_long_lived_ig_token_999");
      expect(res.expiresInSeconds).toBe(5184000);
    });

    it("throws informative error when refreshing an expired Instagram token (reauthorization required)", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: {
            message: "Cannot refresh an expired token. Please log in again.",
          },
        }),
      } as any);

      await expect(refreshInstagramLongLivedToken("expired_token")).rejects.toThrow(
        /Reauthorization is required/i
      );
    });

    it("persists Facebook Page tokens with indefinite lifetime (tokenExpiresAt: null)", async () => {
      let savedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "upsert").mockImplementationOnce(((args: any) => {
        savedData = args.create;
        return Promise.resolve({ id: "fb_conn_1", ...args.create });
      }) as any);

      await saveFacebookPageConnection({
        adminId: 42,
        page: {
          id: "page_rebx_indefinite",
          name: "Official REBX Real Estate",
          category: "Real Estate Company",
          accessToken: "page_token_indefinite",
          tasks: ["CREATE_CONTENT", "MANAGE"],
          canPublish: true,
        },
      });

      expect(savedData).toBeDefined();
      expect(savedData.tokenExpiresAt).toBeNull();
      expect(savedData.metadata?.tokenLifetime).toBe("indefinite_until_revoked");
    });

    it("detects expired tokens and automatically surfaces EXPIRED status in safe DTOs", () => {
      const expiredAccount: any = {
        id: "acc_expired_1",
        platform: "INSTAGRAM",
        status: "CONNECTED",
        connectedByAdminId: 42,
        tokenExpiresAt: new Date(Date.now() - 3600000), // Expired 1 hour ago
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      expect(isSocialAccountTokenExpired(expiredAccount)).toBe(true);

      const safeDto = sanitizeSocialAccount(expiredAccount, 42);
      expect(safeDto.status).toBe("EXPIRED");
    });

    it("rejects replay attacks on confirmFacebookPageConnectionAction", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_already_used",
        state: "replay_fb_state",
        platform: "FACEBOOK",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: new Date(Date.now() - 5000), // Already consumed
        metadata: { candidatePages: [] },
      } as any);

      const res = await confirmFacebookPageConnectionAction({
        selectionState: "replay_fb_state",
        selectedPageId: "page_123",
      });

      expect(res.success).toBe(false);
      expect(res.message).toContain("already been completed");
    });

    it("rejects cross-administrator Page confirmation attempts", async () => {
      // Mock session as Admin 99
      mockActiveAdmin = {
        id: 99,
        role: "ADMIN",
        name: "Admin Attacker",
        email: "attacker@rebx.app",
      };

      // State was created by Admin 42
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValueOnce({
        id: "state_admin_42",
        state: "fb_select_state_owner_42",
        platform: "FACEBOOK",
        adminId: 42,
        redirectUri: "http://localhost:3000/callback",
        expiresAt: new Date(Date.now() + 600000),
        consumedAt: null,
        metadata: { candidatePages: [] },
      } as any);

      const res = await confirmFacebookPageConnectionAction({
        selectionState: "fb_select_state_owner_42",
        selectedPageId: "page_123",
      });

      expect(res.success).toBe(false);
      expect(res.message).toContain("Forbidden");
    });

    it("inspects Meta token validity via debug_token detecting valid, expired and revoked states", async () => {
      // 1. Valid token
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            is_valid: true,
            app_id: "test_meta_app_id",
            type: "PAGE",
            scopes: ["pages_manage_posts"],
            expires_at: 0,
          },
        }),
      } as any);

      const validRes = await inspectMetaTokenValidity("valid_token");
      expect(validRes.isValid).toBe(true);
      expect(validRes.isRevoked).toBe(false);
      expect(validRes.type).toBe("PAGE");

      // 2. Revoked token (Error code 190 subcode 460 - password changed)
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        json: async () => ({
          error: {
            code: 190,
            error_subcode: 460,
            message: "Error validating access token: The session has been invalidated because the user changed their password.",
          },
        }),
      } as any);

      const revokedRes = await inspectMetaTokenValidity("revoked_token");
      expect(revokedRes.isValid).toBe(false);
      expect(revokedRes.isRevoked).toBe(true);
      expect(revokedRes.errorSubcode).toBe(460);
    });

    it("renewInstagramAccountToken decrypts, calls Meta refresh, updates DB and updates tokenExpiresAt", async () => {
      let updatedData: any = null;
      const initialEncryptedToken = encryptToken("current_valid_ig_token");

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "ig_acc_1",
        platform: "INSTAGRAM",
        status: "CONNECTED",
        connectedByAdminId: 42,
        encryptedAccessToken: initialEncryptedToken,
        tokenExpiresAt: new Date(Date.now() + 86400000), // 1 day remaining
      } as any);

      // Mock refresh response
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: "newly_refreshed_long_lived_token",
          token_type: "bearer",
          expires_in: 5184000,
        }),
      } as any);

      vi.spyOn(prisma.socialMediaAccount, "update").mockImplementationOnce(((args: any) => {
        updatedData = args.data;
        return Promise.resolve({
          id: "ig_acc_1",
          platform: "INSTAGRAM",
          status: "CONNECTED",
          connectedByAdminId: 42,
          platformAccountId: "ig_user_1",
          platformAccountName: "REBX Official",
          platformAccountHandle: "@rebx.official",
          scopes: "instagram_business_basic,instagram_business_content_publishing",
          tokenExpiresAt: args.data.tokenExpiresAt,
          connectedAt: new Date(),
          updatedAt: new Date(),
        });
      }) as any);

      const res = await renewInstagramAccountToken("ig_acc_1", 42);
      expect(res.success).toBe(true);
      expect(updatedData).toBeDefined();
      expect(updatedData.status).toBe("CONNECTED");
      expect(updatedData.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
      // Verify refreshed token in DB is encrypted and decryptable
      expect(decryptToken(updatedData.encryptedAccessToken)).toBe("newly_refreshed_long_lived_token");
    });

    it("markSocialAccountRevoked sets status to REVOKED with metadata", async () => {
      let updatedData: any = null;

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "fb_acc_revoked",
        platform: "FACEBOOK",
        status: "CONNECTED",
        connectedByAdminId: 42,
        metadata: { category: "Real Estate" },
      } as any);

      vi.spyOn(prisma.socialMediaAccount, "update").mockImplementationOnce(((args: any) => {
        updatedData = args.data;
        return Promise.resolve({
          id: "fb_acc_revoked",
          platform: "FACEBOOK",
          status: "REVOKED",
          connectedByAdminId: 42,
          platformAccountId: "fb_page_1",
          platformAccountName: "REBX Page",
          platformAccountHandle: "Official Page",
          metadata: args.data.metadata,
          connectedAt: new Date(),
          updatedAt: new Date(),
        });
      }) as any);

      const res = await markSocialAccountRevoked(
        "fb_acc_revoked",
        42,
        "User changed Facebook password"
      );
      expect(res.success).toBe(true);
      expect(updatedData.status).toBe("REVOKED");
      expect(updatedData.metadata.revocationReason).toBe("User changed Facebook password");
    });
  });
});
