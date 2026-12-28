import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/blog/admin-auth";
import { findEligibleBlogSourceProjects } from "@/lib/blog/sources";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const limit = Number(searchParams.get("limit") || "20");

    const [eligibleProjects, recentLogs] = await Promise.all([
      findEligibleBlogSourceProjects(Number.isFinite(limit) ? limit : 20),
      prisma.blogGenerationLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ]);

    return NextResponse.json(
      {
        success: true,
        data: {
          eligibleProjects: eligibleProjects.map((p) => ({
            id: p.id,
            title: p.title,
            category: p.category,
            approvedAt: p.approvedAt?.toISOString() ?? null,
            sceneCount: p.scenes.length,
            publishedPlatforms: p.socialPublishJobs.map((j) => j.historicalPlatform),
          })),
          recentLogs,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    console.error("GET /api/admin/blog/eligible error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch eligible blog sources" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
