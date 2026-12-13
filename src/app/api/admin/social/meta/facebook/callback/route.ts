import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  validateAndConsumeOAuthState,
  createOAuthState,
  getPublicAppOrigin,
} from "@/lib/security/oauth-state";
import {
  exchangeFacebookCode,
  exchangeFacebookLongLivedUserToken,
  getFacebookManageablePages,
  getMetaConfig,
} from "@/lib/security/meta-oauth";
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
      "Session expired. Please log in as an administrator to complete Facebook authorization."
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

  // 2. Handle provider-returned OAuth errors
  const error = req.nextUrl.searchParams.get("error");
  const errorDescription =
    req.nextUrl.searchParams.get("error_description") ||
    req.nextUrl.searchParams.get("error_reason");

  if (error) {
    dashboardUrl.searchParams.set(
      "error",
      `Facebook authorization denied: ${errorDescription || error}`
    );
    return NextResponse.redirect(dashboardUrl);
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");

  if (!code || !state) {
    dashboardUrl.searchParams.set(
      "error",
      "Invalid callback parameters: missing code or state."
    );
    return NextResponse.redirect(dashboardUrl);
  }

  try {
    // 3. One-time server-side state validation and consumption
    await validateAndConsumeOAuthState({
      state,
      adminId: admin.id,
      platform: "FACEBOOK",
    });

    // 4. Exchange code for user token
    const { userAccessToken } = await exchangeFacebookCode(code);

    // 5. Exchange for long-lived user token
    const { longLivedUserToken } =
      await exchangeFacebookLongLivedUserToken(userAccessToken);

    // 6. Retrieve candidate Pages managed by authorizing administrator
    const pages = await getFacebookManageablePages(longLivedUserToken);

    if (pages.length === 0) {
      dashboardUrl.searchParams.set(
        "error",
        "No Facebook Pages found. You must be an administrator or editor of the official REBX Facebook Page to connect it."
      );
      return NextResponse.redirect(dashboardUrl);
    }

    const config = getMetaConfig();

    // 7. Store candidate Pages safely in a short-lived pending selection state
    // Page access tokens are encrypted with AES-256-GCM before storage
    const selectionState = await createOAuthState({
      adminId: admin.id,
      platform: "FACEBOOK",
      redirectUri: config.facebookRedirectUri,
      expiresInMinutes: 15,
      metadata: {
        isPendingPageSelection: true,
        candidatePages: pages.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          tasks: p.tasks,
          canPublish: p.canPublish,
          encryptedAccessToken: encryptToken(p.accessToken),
        })),
      },
    });

    // 8. Redirect administrator to dashboard to select official REBX Page
    dashboardUrl.searchParams.set("select_facebook_page", selectionState);
    return NextResponse.redirect(dashboardUrl);
  } catch (err: any) {
    dashboardUrl.searchParams.set(
      "error",
      err?.message || "Facebook authorization failed during token exchange."
    );
    return NextResponse.redirect(dashboardUrl);
  }
}
