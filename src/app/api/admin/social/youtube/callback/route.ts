import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  validateAndConsumeOAuthState,
  createOAuthState,
  getPublicAppOrigin,
} from "@/lib/security/oauth-state";
import {
  exchangeYouTubeCode,
  getYouTubeChannelDetails,
  getGoogleConfig,
} from "@/lib/security/google-oauth";
import { encryptToken } from "@/lib/security/encryption";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const dashboardUrl = new URL("/admin/dashboard/video-studio", getPublicAppOrigin(req));
  dashboardUrl.searchParams.set("tab", "accounts");

  // 1. Verify authenticated administrator session
  const session = await auth();
  if (!session?.user) {
    dashboardUrl.searchParams.set(
      "error",
      "Session expired. Please log in as an administrator to complete YouTube authorization."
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

  // 2. Handle Google-returned OAuth errors
  const error = req.nextUrl.searchParams.get("error");
  const errorDescription = req.nextUrl.searchParams.get("error_description");

  if (error) {
    dashboardUrl.searchParams.set(
      "error",
      `Google authorization denied: ${errorDescription || error}`
    );
    return NextResponse.redirect(dashboardUrl);
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  if (!code || !state) {
    dashboardUrl.searchParams.set(
      "error",
      "Invalid callback parameters: missing code or state from Google."
    );
    return NextResponse.redirect(dashboardUrl);
  }

  try {
    // 3. One-time server-side state validation and consumption
    await validateAndConsumeOAuthState({
      state,
      adminId: admin.id,
      platform: "YOUTUBE",
    });

    // 4. Exchange authorization code for tokens server-side
    const tokenResult = await exchangeYouTubeCode(code);

    // 5. Retrieve channel identity from YouTube Data API v3
    const channelInfo = await getYouTubeChannelDetails(tokenResult.accessToken);

    const config = getGoogleConfig();

    // 6. Store channel details and encrypted tokens in a short-lived pending confirmation state
    // Required: Display channel details to admin and require explicit confirmation
    // "I confirm that this is the official REBX YouTube channel." before saving CONNECTED record.
    const confirmationState = await createOAuthState({
      adminId: admin.id,
      platform: "YOUTUBE",
      redirectUri: config.youtubeRedirectUri,
      expiresInMinutes: 15,
      metadata: {
        isPendingChannelConfirmation: true,
        channelInfo,
        encryptedAccessToken: encryptToken(tokenResult.accessToken),
        encryptedRefreshToken: tokenResult.refreshToken
          ? encryptToken(tokenResult.refreshToken)
          : null,
        expiresInSeconds: tokenResult.expiresInSeconds,
        scope: tokenResult.scope,
      },
    });

    // 7. Redirect administrator to dashboard to review and confirm the official REBX channel
    dashboardUrl.searchParams.set("confirm_youtube_channel", confirmationState);
    return NextResponse.redirect(dashboardUrl);
  } catch (err: any) {
    dashboardUrl.searchParams.set(
      "error",
      err?.message || "YouTube authorization failed during token or channel verification."
    );
    return NextResponse.redirect(dashboardUrl);
  }
}
