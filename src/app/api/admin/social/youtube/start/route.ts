import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { createOAuthState, getPublicAppOrigin } from "@/lib/security/oauth-state";
import {
  isGoogleConfigured,
  getGoogleConfig,
  buildYouTubeAuthUrl,
} from "@/lib/security/google-oauth";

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

  if (!isGoogleConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/admin/dashboard/social-accounts?error=" +
          encodeURIComponent(
            "Google OAuth developer credentials (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) are not configured."
          ),
        origin
      )
    );
  }

  const config = getGoogleConfig();
  const state = await createOAuthState({
    adminId: admin.id,
    platform: "YOUTUBE",
    redirectUri: config.youtubeRedirectUri,
  });

  const authUrl = buildYouTubeAuthUrl(state);
  return NextResponse.redirect(authUrl);
}
