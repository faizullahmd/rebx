import { NextResponse } from "next/server";
import { blogAdminErrorResponse, requireAdminApi } from "@/lib/blog/admin-auth";
import { rejectAdminBlogPost } from "@/lib/blog/admin";
import { adminBlogRejectSchema } from "@/lib/blog/schemas";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = adminBlogRejectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message ?? "Invalid rejection reason",
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const updated = await rejectAdminBlogPost(
      id,
      parsed.data.reason,
      authResult.adminUser
    );
    return NextResponse.json(
      { success: true, data: updated },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to reject blog article");
  }
}
