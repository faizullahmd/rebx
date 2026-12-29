import { NextResponse } from "next/server";
import { blogAdminErrorResponse, requireAdminApi } from "@/lib/blog/admin-auth";
import { publishAdminBlogPost } from "@/lib/blog/admin";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { id } = await context.params;
    const updated = await publishAdminBlogPost(id, authResult.adminUser);
    return NextResponse.json(
      { success: true, data: updated },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to publish blog article");
  }
}
