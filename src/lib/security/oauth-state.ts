import "server-only";

import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import type { SocialPlatform } from "@prisma/client";

/**
 * Resolves the public-facing application origin for OAuth redirects behind reverse proxies
 * (e.g. DigitalOcean App Platform / Nginx where req.url may be http://localhost:8080).
 */
export function getPublicAppOrigin(req: Request): string {
  const configured =
    process.env.NEXTAUTH_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }

  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const forwardedProto =
      req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
    return `${forwardedProto}://${forwardedHost}`;
  }

  const host = req.headers.get("host")?.trim();
  if (host && !host.startsWith("localhost:") && !host.startsWith("127.0.0.1:")) {
    return `https://${host}`;
  }

  return new URL(req.url).origin;
}

export interface CreateOAuthStateParams {
  adminId: number;
  platform: SocialPlatform;
  redirectUri: string;
  metadata?: Record<string, any> | null;
  expiresInMinutes?: number;
}

export interface ValidateAndConsumeOAuthStateParams {
  state: string;
  adminId: number;
  platform: SocialPlatform;
}

/**
 * Creates a cryptographically secure, unpredictable OAuth state value
 * bound to the initiating administrator, platform, and callback URI.
 */
export async function createOAuthState({
  adminId,
  platform,
  redirectUri,
  metadata = null,
  expiresInMinutes = 15,
}: CreateOAuthStateParams): Promise<string> {
  if (!adminId || typeof adminId !== "number") {
    throw new Error("Cannot create OAuth state without a valid authenticated admin ID.");
  }

  // 32 bytes (256 bits) of cryptographically secure random entropy
  const state = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000);

  await prisma.oAuthState.create({
    data: {
      state,
      platform,
      adminId,
      redirectUri,
      metadata: metadata ?? undefined,
      expiresAt,
    },
  });

  return state;
}

/**
 * Validates and consumes an OAuth state exactly once.
 *
 * Protection checks:
 * 1. State must exist in the database.
 * 2. State must not have been previously consumed (Replay Protection).
 * 3. State must not be expired (Time-to-Live check).
 * 4. State must belong to the current authenticated administrator (Cross-admin Protection).
 * 5. State must match the expected platform (Platform mix-up Protection).
 */
export async function validateAndConsumeOAuthState({
  state,
  adminId,
  platform,
}: ValidateAndConsumeOAuthStateParams) {
  if (!state || typeof state !== "string") {
    throw new Error("Missing or invalid OAuth state parameter.");
  }

  const record = await prisma.oAuthState.findUnique({
    where: { state },
  });

  if (!record) {
    throw new Error("Invalid or unrecognized OAuth state. CSRF validation failed.");
  }

  if (record.consumedAt !== null) {
    throw new Error("OAuth state has already been consumed. Replay attempt detected.");
  }

  if (record.expiresAt < new Date()) {
    throw new Error("OAuth state has expired. Please initiate authorization again.");
  }

  if (record.adminId !== adminId) {
    throw new Error("Security violation: Cross-administrator OAuth authorization rejected.");
  }

  if (record.platform !== platform) {
    throw new Error(`OAuth state platform mismatch: expected ${platform}, got ${record.platform}.`);
  }

  // Atomically claim the state: the conditional update only succeeds for the first caller,
  // so two concurrent callbacks with the same state cannot both pass validation.
  const consumedAt = new Date();
  const claimed = await prisma.oAuthState.updateMany({
    where: { id: record.id, consumedAt: null },
    data: { consumedAt },
  });

  if (claimed.count !== 1) {
    throw new Error("OAuth state has already been consumed. Replay attempt detected.");
  }

  return { ...record, consumedAt };
}

/**
 * Updates metadata for an active OAuth state (e.g. during multi-step Facebook Page selection)
 */
export async function updateOAuthStateMetadata(
  stateId: string,
  adminId: number,
  metadata: Record<string, any>
) {
  const record = await prisma.oAuthState.findUnique({
    where: { id: stateId },
  });

  if (!record || record.adminId !== adminId) {
    throw new Error("OAuth state not found or unauthorized.");
  }

  return prisma.oAuthState.update({
    where: { id: stateId },
    data: { metadata },
  });
}
