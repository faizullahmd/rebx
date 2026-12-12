import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { createOAuthState, getPublicAppOrigin } from "@/lib/security/oauth-state";
import {
  isMetaConfigured,
  getMetaConfig,
  buildFacebookAuthUrl,
} from "@/lib/security/meta-oauth";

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

  if (!isMetaConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/admin/dashboard/social-accounts?error=" +
          encodeURIComponent(
            "Meta developer credentials (META_APP_ID, META_APP_SECRET) are not configured."
          ),
        origin
      )
    );
  }

  const config = getMetaConfig();
  const state = await createOAuthState({
    adminId: admin.id,
    platform: "FACEBOOK",
    redirectUri: config.facebookRedirectUri,
  });

  const authUrl = buildFacebookAuthUrl(state);
  return NextResponse.redirect(authUrl);
}
