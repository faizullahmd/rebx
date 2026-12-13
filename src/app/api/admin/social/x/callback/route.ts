import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  validateAndConsumeOAuthState,
  createOAuthState,
  getPublicAppOrigin,
} from "@/lib/security/oauth-state";
import {
  exchangeXCode,
  getXAccountDetails,
  getXConfig,
} from "@/lib/security/x-oauth";
import { encryptToken, decryptToken } from "@/lib/security/encryption";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const dashboardUrl = new URL("/admin/dashboard/video-studio", getPublicAppOrigin(req));
  dashboardUrl.searchParams.set("tab", "accounts");

  // 1. Verify authenticated administrator session
  const session = await auth();
  if (!session?.user) {
    dashboardUrl.searchParams.set(
      "error",
      "Session expired. Please log in as an administrator to complete X authorization."
    );
    return NextResponse.redirect(dashboardUrl);
  }

  const numericId = Number(session.user.id);
  const admin = Number.isNaN(numericId)
    ? null
    : await prisma.user.findUnique({
        where: { id: numericId },
        select: { id: true, role: true },
      });

  if (!admin || admin.role !== "ADMIN") {
    dashboardUrl.searchParams.set(
      "error",
      "Forbidden: Administrator privileges required."
    );
    return NextResponse.redirect(dashboardUrl);
  }

  // 2. Handle X-returned OAuth errors
  const error = req.nextUrl.searchParams.get("error");
  const errorDescription = req.nextUrl.searchParams.get("error_description");

  if (error) {
    dashboardUrl.searchParams.set(
      "error",
      `X authorization denied: ${errorDescription || error}`
    );
    return NextResponse.redirect(dashboardUrl);
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  if (!code || !state) {
    dashboardUrl.searchParams.set(
      "error",
      "Invalid callback parameters: missing code or state from X."
    );
    return NextResponse.redirect(dashboardUrl);
  }

  try {
    // 3. One-time server-side state validation and atomic consumption
    const consumedState = await validateAndConsumeOAuthState({
      state,
      adminId: admin.id,
      platform: "X",
    });

    const meta = (consumedState.metadata as any) || {};
    if (!meta.encryptedCodeVerifier) {
      throw new Error(
        "PKCE security violation: No verifier associated with this authorization session."
      );
    }

    // 4. Decrypt the PKCE code verifier server-side
    const codeVerifier = decryptToken(meta.encryptedCodeVerifier);

    // 5. Exchange authorization code with PKCE verifier for tokens server-side
    const tokenResult = await exchangeXCode(code, codeVerifier);

    // 6. Retrieve authenticated X account identity via API v2 /2/users/me
    const accountInfo = await getXAccountDetails(tokenResult.accessToken);

    const config = getXConfig();

    // 7. Store account details and encrypted tokens in a short-lived pending confirmation state
    // Required: Display account details to admin and require explicit confirmation:
    // "I confirm that this is the official REBX X account." before saving CONNECTED record.
    const confirmationState = await createOAuthState({
      adminId: admin.id,
      platform: "X",
      redirectUri: config.xRedirectUri,
      expiresInMinutes: 15,
      metadata: {
        isPendingAccountConfirmation: true,
        accountInfo,
        encryptedAccessToken: encryptToken(tokenResult.accessToken),
        encryptedRefreshToken: tokenResult.refreshToken
          ? encryptToken(tokenResult.refreshToken)
          : null,
        expiresInSeconds: tokenResult.expiresInSeconds,
        scope: tokenResult.scope,
      },
    });

    // 8. Redirect administrator to dashboard to review and confirm the official REBX account
    dashboardUrl.searchParams.set("confirm_x_account", confirmationState);
    return NextResponse.redirect(dashboardUrl);
  } catch (err: any) {
    dashboardUrl.searchParams.set(
      "error",
      err?.message || "X authorization failed during token or account verification."
    );
    return NextResponse.redirect(dashboardUrl);
  }
}
