import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { createOAuthState, getPublicAppOrigin } from "@/lib/security/oauth-state";
import {
  isXConfigured,
  getXConfig,
  generatePkceVerifier,
  generatePkceChallenge,
  buildXAuthUrl,
} from "@/lib/security/x-oauth";
import { encryptToken } from "@/lib/security/encryption";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = getPublicAppOrigin(req);
  const session = await auth();
  if (!session?.user) {
    return NextResponse.redirect(new URL("/login", origin));
  }

  const numericId = Number(session.user.id);
  const admin = Number.isNaN(numericId)
    ? null
    : await prisma.user.findUnique({
        where: { id: numericId },
        select: { id: true, role: true },
      });

  if (!admin || admin.role !== "ADMIN") {
    return NextResponse.redirect(new URL("/unauthorized", origin));
  }

  if (!isXConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/admin/dashboard/social-accounts?error=" +
          encodeURIComponent(
            "X (Twitter) OAuth developer credentials (X_CLIENT_ID) are not configured."
          ),
        origin
      )
    );
  }

  const config = getXConfig();

  // 1. Generate cryptographically secure random PKCE code verifier and S256 challenge
  const codeVerifier = generatePkceVerifier();
  const codeChallenge = generatePkceChallenge(codeVerifier);

  // 2. Encrypt the verifier before database storage
  const encryptedCodeVerifier = encryptToken(codeVerifier);

  // 3. Create administrator-bound OAuth state containing the encrypted PKCE verifier
  const state = await createOAuthState({
    adminId: admin.id,
    platform: "X",
    redirectUri: config.xRedirectUri,
    expiresInMinutes: 15,
    metadata: {
      encryptedCodeVerifier,
    },
  });

  // 4. Build authorization URL and redirect to X
  const authUrl = buildXAuthUrl(state, codeChallenge);
  return NextResponse.redirect(authUrl);
}
