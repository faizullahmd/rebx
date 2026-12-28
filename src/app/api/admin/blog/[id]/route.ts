import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { blogAdminErrorResponse, requireAdminApi } from "@/lib/blog/admin-auth";
import { getAdminBlogPostHistory, updateAdminBlogPost } from "@/lib/blog/admin";

export const dynamic = "force-dynamic";
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { id } = await context.params;
    const post = await prisma.blogPost.findUnique({
      where: { id },
      include: {
        sourceProject: { select: { id: true, title: true, category: true } },
        approvedBy: { select: { id: true, name: true, email: true } },
      },
    });

    if (!post) {
      return NextResponse.json(
        { success: false, error: "Blog article not found." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const history = await getAdminBlogPostHistory(id);
    return NextResponse.json(
      { success: true, data: { post, history } },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to fetch blog article");
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    const updated = await updateAdminBlogPost(id, body, authResult.adminUser);

    return NextResponse.json(
      { success: true, data: updated },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to update blog article");
  }
}
