import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { createOAuthState, getPublicAppOrigin } from "@/lib/security/oauth-state";
import {
  isInstagramConfigured,
  getMetaConfig,
  buildInstagramAuthUrl,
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

  if (!isInstagramConfigured()) {
    return NextResponse.redirect(
      new URL(
        "/admin/dashboard/social-accounts?error=" +
          encodeURIComponent(
            "Instagram developer credentials (META_INSTAGRAM_APP_ID, META_INSTAGRAM_APP_SECRET) are not configured."
          ),
        origin
      )
    );
  }

  const config = getMetaConfig();
  const state = await createOAuthState({
    adminId: admin.id,
    platform: "INSTAGRAM",
    redirectUri: config.instagramRedirectUri,
  });

  const authUrl = buildInstagramAuthUrl(state);
  return NextResponse.redirect(authUrl);
}
