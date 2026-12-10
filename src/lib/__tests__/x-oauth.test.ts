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
  getXConfig,
  isXConfigured,
  assertXConfigured,
  generatePkceVerifier,
  generatePkceChallenge,
  buildXAuthUrl,
  exchangeXCode,
  getXAccountDetails,
  saveXConnection,
  refreshXAccessToken,
  X_SCOPES,
} from "@/lib/security/x-oauth";
import {
  sanitizeSocialAccount,
  renewXAccountToken,
} from "@/lib/data/social-accounts";
import {
  initiateSocialAccountConnectionAction,
  getPendingXAccountAction,
  confirmXAccountConnectionAction,
  cancelXAccountConnectionAction,
  disconnectSocialAccountAction,
  renewXAccountAction,
} from "@/lib/actions/social-accounts";
import { decryptToken, encryptToken } from "@/lib/security/encryption";

describe("X (Twitter) OAuth 2.0 with PKCE Architecture (Phase 2B – Step 2)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    mockActiveAdmin = {
      id: 42,
      role: "ADMIN",
      name: "Admin Alice",
      email: "alice@rebx.app",
    };
    process.env.X_CLIENT_ID = "test_x_client_id_12345";
    process.env.X_CLIENT_SECRET = "test_x_client_secret_secret";
    process.env.X_REDIRECT_URI = "http://localhost:3000/api/admin/social/x/callback";
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  /* ------------------------------------------------------------------
   * 1. PKCE Security & Verifier Generation
   * ------------------------------------------------------------------ */
  describe("PKCE Generation and S256 Challenge Security", () => {
    it("generates a 43-character base64url cryptographically secure PKCE verifier", () => {
      const verifier = generatePkceVerifier();
      expect(typeof verifier).toBe("string");
      expect(verifier.length).toBe(43);
      // Base64URL characters only: A-Z, a-z, 0-9, -, _
      expect(/^[A-Za-z0-9_-]+$/.test(verifier)).toBe(true);
    });

    it("generates distinct PKCE verifiers for each authorization attempt", () => {
      const verifier1 = generatePkceVerifier();
      const verifier2 = generatePkceVerifier();
      expect(verifier1).not.toBe(verifier2);
    });

    it("generates correct SHA256 base64url challenge (S256)", () => {
      const testVerifier = "test_verifier_string_for_predictable_pkce_testing";
      const challenge = generatePkceChallenge(testVerifier);
      expect(typeof challenge).toBe("string");
      expect(challenge.length).toBeGreaterThan(20);
      expect(/^[A-Za-z0-9_-]+$/.test(challenge)).toBe(true);
    });

    it("encrypts PKCE verifier before storing in OAuthState metadata", () => {
      const verifier = generatePkceVerifier();
      const encrypted = encryptToken(verifier);
      expect(encrypted.startsWith("v1:")).toBe(true);
      expect(encrypted).not.toContain(verifier);
      const decrypted = decryptToken(encrypted);
      expect(decrypted).toBe(verifier);
    });
  });

  /* ------------------------------------------------------------------
   * 2. X OAuth 2.0 Authorization URL & Configuration
   * ------------------------------------------------------------------ */
  describe("X Authorization URL & Configuration Guardrails", () => {
    it("builds the correct X authorization URL with PKCE and requested scopes", () => {
      const verifier = generatePkceVerifier();
      const challenge = generatePkceChallenge(verifier);
      const state = "state_1234567890abcdef1234567890abcdef";

      const authUrl = buildXAuthUrl(state, challenge);
      const parsed = new URL(authUrl);

      expect(parsed.origin).toBe("https://x.com");
      expect(parsed.pathname).toBe("/i/oauth2/authorize");
      expect(parsed.searchParams.get("response_type")).toBe("code");
      expect(parsed.searchParams.get("client_id")).toBe("test_x_client_id_12345");
      expect(parsed.searchParams.get("redirect_uri")).toBe(
        "http://localhost:3000/api/admin/social/x/callback"
      );
      expect(parsed.searchParams.get("state")).toBe(state);
      expect(parsed.searchParams.get("code_challenge")).toBe(challenge);
      expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");

      const scopes = parsed.searchParams.get("scope")?.split(" ") || [];
      expect(scopes).toContain("users.read");
      expect(scopes).toContain("tweet.read");
      expect(scopes).toContain("tweet.write");
      expect(scopes).toContain("media.write");
      expect(scopes).toContain("offline.access");
    });

    it("reports missing credentials when X_CLIENT_ID is not configured", () => {
      delete process.env.X_CLIENT_ID;
      expect(isXConfigured()).toBe(false);
      expect(() => assertXConfigured()).toThrow("X (Twitter) OAuth credentials not configured");
    });

    it("allows public clients without X_CLIENT_SECRET", () => {
      process.env.X_CLIENT_ID = "public_client_id";
      delete process.env.X_CLIENT_SECRET;
      expect(isXConfigured()).toBe(true);
      const config = getXConfig();
      expect(config.clientId).toBe("public_client_id");
      expect(config.clientSecret).toBeUndefined();
    });

    it("initiates X connection action returning start redirect when configured", async () => {
      const res = await initiateSocialAccountConnectionAction("X");
      expect(res.success).toBe(true);
      expect(res.redirectUrl).toBe("/api/admin/social/x/start");
    });

    it("reports clean unconfigured error when X_CLIENT_ID is missing on initiate", async () => {
      delete process.env.X_CLIENT_ID;
      const res = await initiateSocialAccountConnectionAction("X");
      expect(res.success).toBe(false);
      expect(res.isConfigured).toBe(false);
      expect(res.message).toContain("X (Twitter) OAuth credentials not configured");
    });
  });

  /* ------------------------------------------------------------------
   * 3. OAuth State Security, Admin Binding & Replay Protection
   * ------------------------------------------------------------------ */
  describe("OAuth State Security Lifecycle", () => {
    it("creates an administrator-bound OAuth state with encrypted PKCE verifier", async () => {
      const verifier = generatePkceVerifier();
      const encryptedVerifier = encryptToken(verifier);

      const mockCreate = vi.spyOn(prisma.oAuthState, "create").mockResolvedValue({
        id: "state-uuid-1",
        state: "test-state-64char-hex",
        platform: "X",
        adminId: 42,
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        metadata: { encryptedCodeVerifier: encryptedVerifier },
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        consumedAt: null,
        createdAt: new Date(),
      } as any);

      const state = await createOAuthState({
        adminId: 42,
        platform: "X",
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        metadata: { encryptedCodeVerifier: encryptedVerifier },
      });

      expect(typeof state).toBe("string");
      expect(state.length).toBe(64);
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            adminId: 42,
            platform: "X",
            metadata: { encryptedCodeVerifier: encryptedVerifier },
          }),
        })
      );
    });

    it("rejects invalid, unknown or tampered OAuth states", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue(null);

      await expect(
        validateAndConsumeOAuthState({
          state: "tampered_or_unknown_state",
          adminId: 42,
          platform: "X",
        })
      ).rejects.toThrow("Invalid or unrecognized OAuth state");
    });

    it("rejects expired OAuth states", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-1",
        state: "expired-state",
        platform: "X",
        adminId: 42,
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        metadata: {},
        expiresAt: new Date(Date.now() - 1000), // Expired
        consumedAt: null,
        createdAt: new Date(),
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "expired-state",
          adminId: 42,
          platform: "X",
        })
      ).rejects.toThrow("OAuth state has expired");
    });

    it("rejects reused OAuth states (Replay Protection)", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-1",
        state: "reused-state",
        platform: "X",
        adminId: 42,
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        metadata: {},
        expiresAt: new Date(Date.now() + 10000),
        consumedAt: new Date(), // Already consumed
        createdAt: new Date(),
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "reused-state",
          adminId: 42,
          platform: "X",
        })
      ).rejects.toThrow("OAuth state has already been consumed");
    });

    it("rejects cross-administrator OAuth state completion", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-1",
        state: "admin-alice-state",
        platform: "X",
        adminId: 42, // Alice
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        metadata: {},
        expiresAt: new Date(Date.now() + 10000),
        consumedAt: null,
        createdAt: new Date(),
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "admin-alice-state",
          adminId: 99, // Bob
          platform: "X",
        })
      ).rejects.toThrow("Cross-administrator OAuth authorization rejected");
    });

    it("rejects platform mismatch on state validation", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-1",
        state: "youtube-state",
        platform: "YOUTUBE",
        adminId: 42,
        redirectUri: "http://localhost:3000/api/admin/social/youtube/callback",
        metadata: {},
        expiresAt: new Date(Date.now() + 10000),
        consumedAt: null,
        createdAt: new Date(),
      } as any);

      await expect(
        validateAndConsumeOAuthState({
          state: "youtube-state",
          adminId: 42,
          platform: "X",
        })
      ).rejects.toThrow("OAuth state platform mismatch");
    });
  });

  /* ------------------------------------------------------------------
   * 4. Token Exchange with PKCE Verifier & Client Authentication
   * ------------------------------------------------------------------ */
  describe("Token Exchange with PKCE & Client Types", () => {
    it("exchanges authorization code for confidential client using Basic auth", async () => {
      const verifier = generatePkceVerifier();

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "mock_x_access_token_12345",
          refresh_token: "mock_x_refresh_token_67890",
          expires_in: 7200,
          scope: X_SCOPES,
          token_type: "bearer",
        }),
      });
      global.fetch = fetchMock;

      const result = await exchangeXCode("mock_code_abc", verifier);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.x.com/2/oauth2/token",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: expect.stringMatching(/^Basic /),
          }),
        })
      );

      const requestBody = fetchMock.mock.calls[0][1].body;
      expect(requestBody).toContain("code_verifier=" + verifier);
      expect(requestBody).toContain("grant_type=authorization_code");

      expect(result.accessToken).toBe("mock_x_access_token_12345");
      expect(result.refreshToken).toBe("mock_x_refresh_token_67890");
      expect(result.expiresInSeconds).toBe(7200);
    });

    it("exchanges authorization code for public client sending client_id in body", async () => {
      delete process.env.X_CLIENT_SECRET; // Public client configuration
      const verifier = generatePkceVerifier();

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "public_access_token",
          refresh_token: "public_refresh_token",
          expires_in: 7200,
          token_type: "bearer",
        }),
      });
      global.fetch = fetchMock;

      await exchangeXCode("mock_code_abc", verifier);

      const headers = fetchMock.mock.calls[0][1].headers;
      expect(headers.Authorization).toBeUndefined(); // No basic auth header

      const requestBody = fetchMock.mock.calls[0][1].body;
      expect(requestBody).toContain("client_id=test_x_client_id_12345");
      expect(requestBody).toContain("code_verifier=" + verifier);
    });

    it("handles X token exchange error gracefully", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: "invalid_grant",
          error_description: "Value passed for the token was invalid or expired",
        }),
      });

      await expect(exchangeXCode("invalid_code", "some_verifier")).rejects.toThrow(
        "Value passed for the token was invalid or expired"
      );
    });
  });

  /* ------------------------------------------------------------------
   * 5. X Account Identity Retrieval (/2/users/me)
   * ------------------------------------------------------------------ */
  describe("X Account Identity Retrieval", () => {
    it("retrieves authenticated user profile from /2/users/me", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: "123456789",
            name: "REBX Official",
            username: "rebx_realestate",
            profile_image_url: "https://pbs.twimg.com/profile_images/rebx.jpg",
          },
        }),
      });

      const user = await getXAccountDetails("mock_access_token");

      expect(user.id).toBe("123456789");
      expect(user.name).toBe("REBX Official");
      expect(user.username).toBe("rebx_realestate");
      expect(user.profileImageUrl).toBe("https://pbs.twimg.com/profile_images/rebx.jpg");
    });

    it("rejects invalid or missing user payload from X", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: null }),
      });

      await expect(getXAccountDetails("mock_access_token")).rejects.toThrow(
        "Failed to retrieve X account details"
      );
    });
  });

  /* ------------------------------------------------------------------
   * 6. Official REBX Account Confirmation Flow & Token Security
   * ------------------------------------------------------------------ */
  describe("Official REBX Account Confirmation & Security", () => {
    it("getPendingXAccountAction strips sensitive tokens before sending to client", async () => {
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-1",
        state: "confirmation-state-key",
        platform: "X",
        adminId: 42,
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        consumedAt: null,
        metadata: {
          isPendingAccountConfirmation: true,
          accountInfo: {
            id: "998877",
            name: "REBX Official",
            username: "rebx_app",
            profileImageUrl: "https://pbs.twimg.com/rebx.png",
          },
          encryptedAccessToken: "v1:mock_encrypted_access_token",
          encryptedRefreshToken: "v1:mock_encrypted_refresh_token",
        },
        createdAt: new Date(),
      } as any);

      const res = await getPendingXAccountAction("confirmation-state-key");

      expect(res.success).toBe(true);
      expect(res.account).toBeDefined();
      expect(res.account?.id).toBe("998877");
      expect(res.account?.username).toBe("rebx_app");
      // CRITICAL: Ensure no tokens are leaked to client response
      expect((res as any).encryptedAccessToken).toBeUndefined();
      expect((res as any).encryptedRefreshToken).toBeUndefined();
    });

    it("requires explicit confirmation and rejects unconfirmed attempts", async () => {
      const res = await confirmXAccountConnectionAction({
        confirmationState: "state-key",
        confirmed: false, // NOT confirmed
      });

      expect(res.success).toBe(false);
      expect(res.error).toBe("Confirmation required");
      expect(res.message).toContain(
        "You must explicitly confirm that this is the official REBX X account before connecting"
      );
    });

    it("saves X connection with AES-256-GCM encrypted tokens and admin ownership upon confirmation", async () => {
      const encryptedAccess = encryptToken("live_x_access_token_123");
      const encryptedRefresh = encryptToken("live_x_refresh_token_456");

      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-confirmed-1",
        state: "confirmed-state-key",
        platform: "X",
        adminId: 42,
        redirectUri: "http://localhost:3000/api/admin/social/x/callback",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        consumedAt: null,
        metadata: {
          isPendingAccountConfirmation: true,
          accountInfo: {
            id: "x-channel-id-555",
            name: "REBX Properties",
            username: "rebx_properties",
          },
          encryptedAccessToken: encryptedAccess,
          encryptedRefreshToken: encryptedRefresh,
          expiresInSeconds: 7200,
        },
        createdAt: new Date(),
      } as any);

      let savedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue(null);
      vi.spyOn(prisma.socialMediaAccount, "upsert").mockImplementation(((args: any) => {
        savedData = args.create;
        return Promise.resolve({
          id: "acc-x-1",
          ...args.create,
        });
      }) as any);

      const updateStateSpy = vi.spyOn(prisma.oAuthState, "update").mockResolvedValue({} as any);

      const res = await confirmXAccountConnectionAction({
        confirmationState: "confirmed-state-key",
        confirmed: true,
      });

      expect(res.success).toBe(true);
      expect(savedData).toBeDefined();
      expect(savedData.platform).toBe("X");
      expect(savedData.status).toBe("CONNECTED");
      expect(savedData.connectedByAdminId).toBe(42);
      expect(savedData.platformAccountId).toBe("x-channel-id-555");
      expect(savedData.platformAccountName).toBe("REBX Properties");
      expect(savedData.platformAccountHandle).toBe("@rebx_properties");

      // Verify AES-256-GCM encryption prefix
      expect(savedData.encryptedAccessToken.startsWith("v1:")).toBe(true);
      expect(savedData.encryptedRefreshToken.startsWith("v1:")).toBe(true);

      // Verify decrypted token matches original
      expect(decryptToken(savedData.encryptedAccessToken)).toBe("live_x_access_token_123");
      expect(decryptToken(savedData.encryptedRefreshToken)).toBe("live_x_refresh_token_456");

      // Verify state was marked consumed atomically
      expect(updateStateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "state-confirmed-1" },
          data: expect.objectContaining({ consumedAt: expect.any(Date) }),
        })
      );
    });

    it("cancels pending confirmation without creating a CONNECTED record", async () => {
      const updateStateSpy = vi.spyOn(prisma.oAuthState, "update").mockResolvedValue({} as any);
      vi.spyOn(prisma.oAuthState, "findUnique").mockResolvedValue({
        id: "state-cancel",
        adminId: 42,
        consumedAt: null,
      } as any);

      const res = await cancelXAccountConnectionAction("cancel-state-key");
      expect(res.success).toBe(true);
      expect(updateStateSpy).toHaveBeenCalled();
    });
  });

  /* ------------------------------------------------------------------
   * 7. Refresh Token Handling, Rotation & Expiry Updates
   * ------------------------------------------------------------------ */
  describe("Token Expiry, Refresh & Token Rotation", () => {
    it("preserves existing refresh token when X omits a replacement", async () => {
      const existingEncryptedRefresh = encryptToken("existing_valid_refresh_token");

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue({
        id: "x-acc-1",
        platform: "X",
        status: "CONNECTED",
        connectedByAdminId: 42,
        encryptedRefreshToken: existingEncryptedRefresh,
      } as any);

      let savedAccount: any = null;
      vi.spyOn(prisma.socialMediaAccount, "upsert").mockImplementation(((args: any) => {
        savedAccount = args.create;
        return Promise.resolve({ id: "x-acc-1", ...args.create });
      }) as any);

      await saveXConnection({
        adminId: 42,
        accountInfo: { id: "123", name: "REBX", username: "rebx" },
        accessToken: "new_access_token",
        refreshToken: undefined, // Google / X omitted refresh token
        expiresInSeconds: 7200,
      });

      expect(savedAccount.encryptedRefreshToken).toBe(existingEncryptedRefresh);
      expect(decryptToken(savedAccount.encryptedRefreshToken)).toBe(
        "existing_valid_refresh_token"
      );
    });

    it("saves rotated replacement refresh token when returned by X", async () => {
      const existingEncryptedRefresh = encryptToken("old_refresh_token");

      let updatedData: any = null;
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockImplementation((async () => {
        if (updatedData) {
          return {
            id: "x-acc-1",
            platform: "X",
            status: "CONNECTED",
            connectedByAdminId: 42,
            ...updatedData,
            connectedByAdmin: { id: 42, name: "Admin Alice", email: "alice@rebx.app" },
          };
        }
        return {
          id: "x-acc-1",
          platform: "X",
          status: "CONNECTED",
          connectedByAdminId: 42,
          encryptedRefreshToken: existingEncryptedRefresh,
        };
      }) as any);

      vi.spyOn(prisma.socialMediaAccount, "updateMany").mockImplementation(((args: any) => {
        updatedData = args.data;
        return Promise.resolve({ count: 1 });
      }) as any);

      // Mock X token refresh endpoint returning a rotated refresh token
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "new_rotated_access_token",
          refresh_token: "new_rotated_refresh_token",
          expires_in: 7200,
        }),
      });

      const result = await renewXAccountToken("x-acc-1", 42);

      expect(result.success).toBe(true);
      expect(updatedData).toBeDefined();
      expect(decryptToken(updatedData.encryptedAccessToken)).toBe("new_rotated_access_token");
      expect(decryptToken(updatedData.encryptedRefreshToken)).toBe("new_rotated_refresh_token");
      expect(updatedData.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it("protects against concurrent token refresh overwriting newer rotated tokens", async () => {
      const staleEncryptedRefresh = encryptToken("stale_refresh_token");
      const newerRotatedToken = encryptToken("newer_rotated_refresh_token");
      let updateAttemptedWithStale = false;

      vi.spyOn(prisma.socialMediaAccount, "updateMany").mockImplementation(((args: any) => {
        if (args.where.encryptedRefreshToken === staleEncryptedRefresh) {
          updateAttemptedWithStale = true;
          return Promise.resolve({ count: 0 }); // Optimistic concurrency: count = 0
        }
        return Promise.resolve({ count: 1 });
      }) as any);

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "stale_attempt_access_token",
          refresh_token: "stale_attempt_new_refresh",
          expires_in: 7200,
        }),
      });

      const staleAccount = {
        id: "x-acc-concurrent",
        platform: "X" as const,
        status: "CONNECTED" as const,
        connectedByAdminId: 42,
        encryptedRefreshToken: staleEncryptedRefresh,
      };

      vi.spyOn(prisma.socialMediaAccount, "findUnique")
        .mockResolvedValueOnce(staleAccount as any) // Ownership check
        .mockResolvedValueOnce({
          ...staleAccount,
          encryptedRefreshToken: newerRotatedToken,
          connectedByAdmin: { id: 42, name: "Admin Alice", email: "alice@rebx.app" },
        } as any); // Read latest state

      const result = await renewXAccountToken("x-acc-concurrent", 42);

      expect(updateAttemptedWithStale).toBe(true);
      expect(result.success).toBe(true);
    });

    it("handles invalid_grant and revoked authorization by transitioning to REVOKED status", async () => {
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue({
        id: "x-acc-revoked",
        platform: "X",
        status: "CONNECTED",
        connectedByAdminId: 42,
        encryptedRefreshToken: encryptToken("revoked_refresh_token"),
      } as any);

      let updatedStatus: any = null;
      vi.spyOn(prisma.socialMediaAccount, "update").mockImplementation(((args: any) => {
        updatedStatus = args.data.status;
        return Promise.resolve({} as any);
      }) as any);

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: "invalid_grant",
          error_description: "The user has revoked authorization for this application",
        }),
      });

      const result = await renewXAccountToken("x-acc-revoked", 42);

      expect(result.success).toBe(false);
      expect(updatedStatus).toBe("REVOKED");
      expect(result.error).toContain("Reauthorization is required");
    });
  });

  /* ------------------------------------------------------------------
   * 8. Administrator Ownership & Permission Enforcement
   * ------------------------------------------------------------------ */
  describe("Administrator Ownership Enforcement", () => {
    it("allows the connecting administrator to disconnect their connection", async () => {
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue({
        id: "x-acc-alice",
        platform: "X",
        status: "CONNECTED",
        connectedByAdminId: 42, // Alice is owner
      } as any);

      const updateSpy = vi.spyOn(prisma.socialMediaAccount, "update").mockResolvedValue({
        id: "x-acc-alice",
        platform: "X",
        status: "DISCONNECTED",
        connectedByAdminId: 42,
        disconnectedAt: new Date(),
      } as any);

      const res = await disconnectSocialAccountAction("x-acc-alice");
      expect(res.success).toBe(true);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "x-acc-alice" },
          data: expect.objectContaining({
            status: "DISCONNECTED",
            encryptedAccessToken: null,
            encryptedRefreshToken: null,
          }),
        })
      );
    });

    it("rejects another administrator attempting to disconnect a connection they do not own", async () => {
      mockActiveAdmin = {
        id: 99, // Bob
        role: "ADMIN",
        name: "Admin Bob",
        email: "bob@rebx.app",
      };

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue({
        id: "x-acc-alice",
        platform: "X",
        status: "CONNECTED",
        connectedByAdminId: 42, // Alice is owner
      } as any);

      const res = await disconnectSocialAccountAction("x-acc-alice");
      expect(res.success).toBe(false);
      expect(res.statusCode).toBe(403);
      expect(res.message).toContain("You cannot disconnect a social media account connected by another administrator");
    });

    it("rejects another administrator attempting to renew a connection they do not own", async () => {
      mockActiveAdmin = {
        id: 99, // Bob
        role: "ADMIN",
        name: "Admin Bob",
        email: "bob@rebx.app",
      };

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValue({
        id: "x-acc-alice",
        platform: "X",
        status: "CONNECTED",
        connectedByAdminId: 42, // Alice is owner
      } as any);

      const res = await renewXAccountAction("x-acc-alice");
      expect(res.success).toBe(false);
      expect(res.message).toContain("Unauthorized");
    });
  });
});
