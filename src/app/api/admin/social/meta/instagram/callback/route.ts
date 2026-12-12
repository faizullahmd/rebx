import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  validateAndConsumeOAuthState,
  getPublicAppOrigin,
} from "@/lib/security/oauth-state";
import {
  exchangeInstagramCode,
  exchangeInstagramLongLivedToken,
  getInstagramAccountDetails,
  saveInstagramConnection,
} from "@/lib/security/meta-oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const dashboardUrl = new URL("/admin/dashboard/video-studio", getPublicAppOrigin(req));
  dashboardUrl.searchParams.set("tab", "accounts");

  // 1. Verify authenticated administrator session
  const session = await auth();
  if (!session?.user) {
    dashboardUrl.searchParams.set(
      "error",
      "Session expired. Please log in as an administrator to complete Instagram authorization."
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
      `Instagram authorization denied: ${errorDescription || error}`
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
      platform: "INSTAGRAM",
    });

    // 4. Exchange authorization code for short-lived token
    const { shortLivedToken } = await exchangeInstagramCode(code);

    // 5. Exchange short-lived token for 60-day long-lived token
    const { longLivedToken, expiresInSeconds } =
      await exchangeInstagramLongLivedToken(shortLivedToken);

    // 6. Fetch identity and verify Professional (Business/Creator) account type
    const accountInfo = await getInstagramAccountDetails(longLivedToken);

    // 7. Encrypt token and bind connection to acting administrator
    await saveInstagramConnection({
      adminId: admin.id,
      accountInfo,
      token: longLivedToken,
      expiresInSeconds,
    });

    dashboardUrl.searchParams.set("success", "instagram_connected");
    dashboardUrl.searchParams.set(
      "handle",
      accountInfo.username ? `@${accountInfo.username}` : accountInfo.name
    );
    return NextResponse.redirect(dashboardUrl);
  } catch (err: any) {
    dashboardUrl.searchParams.set(
      "error",
      err?.message || "Instagram connection failed during authorization."
    );
    return NextResponse.redirect(dashboardUrl);
  }
}
