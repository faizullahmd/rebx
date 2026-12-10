import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock @/auth to avoid next-auth pulling next/server in node environment
vi.mock("@/auth", () => ({
  auth: vi.fn(),
  signOut: vi.fn(),
}));

// Mock Next.js cache revalidation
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

import {
  encryptToken,
  decryptToken,
  isEncryptionConfigured,
  getEncryptionKeyFingerprint,
} from "@/lib/security/encryption";
import {
  OFFICIAL_PLATFORM_CONFIGS,
  sanitizeSocialAccount,
  verifySocialAccountOwnership,
  getActivePlatformConnection,
  type SafeSocialMediaAccount,
} from "@/lib/data/social-accounts";
import {
  disconnectSocialAccountAction,
  initiateSocialAccountConnectionAction,
} from "@/lib/actions/social-accounts";
import type { SocialMediaAccount } from "@prisma/client";
import { prisma } from "@/lib/prisma";

describe("Social Media Account Architecture (Phase 2 – Step 1)", () => {
  /* ------------------------------------------------------------------
   * 1. Token Encryption & Security (AES-256-GCM)
   * ------------------------------------------------------------------ */
  describe("Token Encryption (AES-256-GCM)", () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it("should encrypt and decrypt tokens correctly (round-trip) in versioned format", () => {
      const originalToken = "eaab123456789_mock_oauth_secret_access_token_xyz";
      const encrypted = encryptToken(originalToken);

      expect(encrypted).toBeDefined();
      expect(encrypted).not.toEqual(originalToken);

      const parts = encrypted.split(":");
      expect(parts).toHaveLength(4); // v1:iv:authTag:cipher
      expect(parts[0]).toBe("v1");

      const decrypted = decryptToken(encrypted);
      expect(decrypted).toEqual(originalToken);
    });

    it("should decrypt legacy unversioned (3-part) ciphertext for backward compatibility", () => {
      const token = "legacy-token-secret-123";
      const encrypted = encryptToken(token);
      const [, ivHex, authTagHex, cipherHex] = encrypted.split(":");
      const legacyFormat = `${ivHex}:${authTagHex}:${cipherHex}`;

      const decrypted = decryptToken(legacyFormat);
      expect(decrypted).toEqual(token);
    });

    it("should produce different ciphertexts for the same plaintext due to random IV", () => {
      const secret = "rebx-super-secret-token";
      const cipher1 = encryptToken(secret);
      const cipher2 = encryptToken(secret);

      expect(cipher1).not.toEqual(cipher2);
      expect(decryptToken(cipher1)).toEqual(secret);
      expect(decryptToken(cipher2)).toEqual(secret);
    });

    it("should fail gracefully on tampered ciphertext (tamper-evident auth tag)", () => {
      const secret = "confidential-refresh-token";
      const cipher = encryptToken(secret);
      const parts = cipher.split(":");

      // Modify the ciphertext data part slightly
      const tamperedData =
        parts[3].slice(0, -2) + (parts[3].endsWith("0") ? "1" : "0");
      const tamperedPayload = `${parts[0]}:${parts[1]}:${parts[2]}:${tamperedData}`;

      expect(() => decryptToken(tamperedPayload)).toThrow();
    });

    it("should reject empty token input for encryption", () => {
      expect(() => encryptToken("")).toThrow("Cannot encrypt empty token payload");
    });

    it("should reject malformed ciphertext inputs", () => {
      expect(() => decryptToken("invalid-token-string")).toThrow("Malformed ciphertext payload");
      expect(() => decryptToken("abc:def")).toThrow("Malformed ciphertext payload");
    });

    it("should mandate SOCIAL_TOKEN_ENCRYPTION_KEY in production and throw if missing", () => {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.SOCIAL_TOKEN_ENCRYPTION_KEY;

      expect(() => encryptToken("some-token")).toThrow(
        /SOCIAL_TOKEN_ENCRYPTION_KEY is mandatory in production/
      );
    });

    it("should allow development fallback when not in production", () => {
      (process.env as Record<string, string | undefined>).NODE_ENV = "development";
      delete process.env.SOCIAL_TOKEN_ENCRYPTION_KEY;
      process.env.NEXTAUTH_SECRET = "custom-dev-secret-123";

      const enc = encryptToken("dev-token");
      expect(decryptToken(enc)).toBe("dev-token");
    });

    it("should provide key fingerprint without exposing key material", () => {
      const fingerprint = getEncryptionKeyFingerprint();
      expect(fingerprint).toBeDefined();
      expect(fingerprint).toHaveLength(8);
    });
  });

  /* ------------------------------------------------------------------
   * 2. Safe DTO & Secret Sanitization
   * ------------------------------------------------------------------ */
  describe("Safe DTO Sanitization", () => {
    const rawAccount: SocialMediaAccount & {
      connectedByAdmin: { id: number; name: string | null; email: string | null };
    } = {
      id: "cuid_account_1",
      platform: "INSTAGRAM",
      status: "CONNECTED",
      connectedByAdminId: 42,
      platformAccountId: "ig_12345",
      platformAccountName: "REBX Official",
      platformAccountHandle: "@rebx.official",
      encryptedAccessToken: "v1:0102030405060708090a0b0c:0102030405060708090a0b0c0d0e0f10:abcd",
      encryptedRefreshToken: "v1:0102030405060708090a0b0c:0102030405060708090a0b0c0d0e0f10:ef01",
      tokenExpiresAt: new Date("2027-01-01T00:00:00Z"),
      scopes: "instagram_basic,instagram_content_publish",
      metadata: null,
      connectedAt: new Date("2026-11-20T00:00:00Z"),
      disconnectedAt: null,
      createdAt: new Date("2026-11-20T00:00:00Z"),
      updatedAt: new Date("2026-11-20T00:00:00Z"),
      connectedByAdmin: {
        id: 42,
        name: "Admin Alice",
        email: "alice@rebx.app",
      },
    };

    it("must strip all encrypted tokens from the safe DTO", () => {
      const safe = sanitizeSocialAccount(rawAccount, 42);

      // Verify tokens are completely absent from the returned object
      expect((safe as any).encryptedAccessToken).toBeUndefined();
      expect((safe as any).encryptedRefreshToken).toBeUndefined();
      expect(safe.platform).toBe("INSTAGRAM");
      expect(safe.platformAccountHandle).toBe("@rebx.official");
      expect(safe.scopes).toEqual(["instagram_basic", "instagram_content_publish"]);
    });

    it("should mark isOwner as true when requesting admin is the connecting admin", () => {
      const safe = sanitizeSocialAccount(rawAccount, 42);
      expect(safe.isOwner).toBe(true);
      expect(safe.connectedByAdminId).toBe(42);
    });

    it("should mark isOwner as false when another admin requests the account", () => {
      const safe = sanitizeSocialAccount(rawAccount, 99); // Admin 99 is not owner
      expect(safe.isOwner).toBe(false);
      expect(safe.connectedByAdminId).toBe(42);
    });

    it("should parse JSON scopes format when present", () => {
      const jsonAccount = {
        ...rawAccount,
        scopes: '["pages_show_list", "pages_read_engagement"]',
      };
      const safe = sanitizeSocialAccount(jsonAccount, 42);
      expect(safe.scopes).toEqual(["pages_show_list", "pages_read_engagement"]);
    });
  });

  /* ------------------------------------------------------------------
   * 3. Official Platform Configurations
   * ------------------------------------------------------------------ */
  describe("Official Brand Platform Coverage", () => {
    it("should support exactly the 4 required official REBX platforms", () => {
      const supported = Object.keys(OFFICIAL_PLATFORM_CONFIGS);
      expect(supported).toEqual(["INSTAGRAM", "FACEBOOK", "YOUTUBE", "X"]);
    });

    it("each platform config should represent official REBX brand channels", () => {
      expect(OFFICIAL_PLATFORM_CONFIGS.INSTAGRAM.brandName).toContain("Official REBX");
      expect(OFFICIAL_PLATFORM_CONFIGS.FACEBOOK.brandName).toContain("Official REBX");
      expect(OFFICIAL_PLATFORM_CONFIGS.YOUTUBE.brandName).toContain("Official REBX");
      expect(OFFICIAL_PLATFORM_CONFIGS.X.brandName).toContain("Official REBX");
    });
  });

  /* ------------------------------------------------------------------
   * 4. Connection Ownership & Server-Side Security Rules
   * ------------------------------------------------------------------ */
  describe("Ownership Rules & Server Action Security", () => {
    beforeEach(() => {
      mockActiveAdmin = {
        id: 42,
        role: "ADMIN",
        name: "Admin Alice",
        email: "alice@rebx.app",
      };
      vi.restoreAllMocks();
    });

    it("verifySocialAccountOwnership verifies connecting admin match against database", async () => {
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "acc_123",
        connectedByAdminId: 42,
        platform: "INSTAGRAM",
      } as any);

      // Admin 42 is owner
      const resOwner = await verifySocialAccountOwnership("acc_123", 42);
      expect(resOwner.isOwner).toBe(true);
      expect(resOwner.account?.id).toBe("acc_123");

      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "acc_123",
        connectedByAdminId: 42,
        platform: "INSTAGRAM",
      } as any);

      // Admin 99 is not owner
      const resNonOwner = await verifySocialAccountOwnership("acc_123", 99);
      expect(resNonOwner.isOwner).toBe(false);
    });

    it("disconnectSocialAccountAction rejects unauthorized admin with 403 Forbidden", async () => {
      // Set current session as Admin 99 (unauthorized)
      mockActiveAdmin = {
        id: 99,
        role: "ADMIN",
        name: "Unauthorized Admin",
        email: "unauth@rebx.app",
      };

      // Account in DB was connected by Admin 42
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "acc_owned_by_42",
        connectedByAdminId: 42,
        platform: "FACEBOOK",
      } as any);

      const res = await disconnectSocialAccountAction("acc_owned_by_42");
      expect(res.success).toBe(false);
      expect(res.statusCode).toBe(403);
      expect(res.message).toContain("Forbidden");
    });

    it("disconnectSocialAccountAction allows owner admin to disconnect and clears tokens", async () => {
      // Set current session as Admin 42 (owner)
      mockActiveAdmin = {
        id: 42,
        role: "ADMIN",
        name: "Admin Alice",
        email: "alice@rebx.app",
      };

      // Account in DB was connected by Admin 42
      vi.spyOn(prisma.socialMediaAccount, "findUnique").mockResolvedValueOnce({
        id: "acc_owned_by_42",
        connectedByAdminId: 42,
        platform: "FACEBOOK",
      } as any);

      const updateSpy = vi
        .spyOn(prisma.socialMediaAccount, "update")
        .mockResolvedValueOnce({} as any);

      const res = await disconnectSocialAccountAction("acc_owned_by_42");
      expect(res.success).toBe(true);
      expect(res.statusCode).toBe(200);
      expect(res.message).toContain("disconnected successfully");

      // Verify DB update cleared active tokens
      expect(updateSpy).toHaveBeenCalledWith({
        where: { id: "acc_owned_by_42" },
        data: expect.objectContaining({
          status: "DISCONNECTED",
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
        }),
      });
    });
  });

  /* ------------------------------------------------------------------
   * 5. Scope Compliance (No mock tokens or fake connections)
   * ------------------------------------------------------------------ */
  describe("Scope Compliance (No mock tokens or fake connections)", () => {
    it("initiateSocialAccountConnectionAction never returns tokens or fake connections", async () => {
      delete process.env.X_CLIENT_ID;
      const res = await initiateSocialAccountConnectionAction("X");
      expect(res.success).toBe(false);
      expect((res as any).token).toBeUndefined();
      expect((res as any).accessToken).toBeUndefined();
    });
  });
});
