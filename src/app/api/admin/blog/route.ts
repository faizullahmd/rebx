import { NextResponse } from "next/server";
import { blogAdminErrorResponse, requireAdminApi } from "@/lib/blog/admin-auth";
import { listAdminBlogDashboard } from "@/lib/blog/admin";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const data = await listAdminBlogDashboard({
      status: searchParams.get("status") || undefined,
      category: searchParams.get("category") || undefined,
      q: searchParams.get("q") || undefined,
    });

    return NextResponse.json(
      { success: true, data },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to load blog articles");
  }
}
