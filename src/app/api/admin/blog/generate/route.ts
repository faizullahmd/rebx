import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/blog/admin-auth";
import {
  generateBlogArticleFromProject,
  retryFailedBlogGeneration,
} from "@/lib/blog/generator";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(req: Request) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => ({}));
    const projectId =
      typeof body?.projectId === "string" ? body.projectId.trim() : undefined;
    const retryLogId =
      typeof body?.retryLogId === "string" ? body.retryLogId.trim() : undefined;

    const result = retryLogId
      ? await retryFailedBlogGeneration({ logId: retryLogId })
      : await generateBlogArticleFromProject({
          projectId,
          triggerType: "MANUAL",
        });

    if (result.status === "CREATED") {
      return NextResponse.json(
        { success: true, data: result },
        { status: 201, headers: NO_STORE_HEADERS }
      );
    }

    if (result.status === "SKIPPED") {
      const statusCode =
        result.code === "DUPLICATE_BLOG"
          ? 409
          : result.code === "NOT_FOUND"
            ? 404
            : result.code === "NOT_APPROVED" ||
                result.code === "NO_PUBLISHED_SOCIAL_JOB" ||
                result.code === "INVALID_RETRY_STATE"
              ? 400
              : 200;

      return NextResponse.json(
        { success: result.code === "NO_ELIGIBLE_SOURCE", data: result },
        { status: statusCode, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: false, error: result.message, data: result },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error("POST /api/admin/blog/generate error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to generate blog article" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
