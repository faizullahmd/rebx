import { NextResponse } from "next/server";
import { blogAdminErrorResponse, requireAdminApi } from "@/lib/blog/admin-auth";
import {
  cancelScheduleAdminBlogPost,
  scheduleAdminBlogPost,
} from "@/lib/blog/admin";
import { adminBlogScheduleSchema } from "@/lib/blog/schemas";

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
    const parsed = adminBlogScheduleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message ?? "Invalid schedule datetime",
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const updated = await scheduleAdminBlogPost(
      id,
      parsed.data.scheduledFor,
      authResult.adminUser
    );
    return NextResponse.json(
      { success: true, data: updated },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to schedule blog article");
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const { id } = await context.params;
    const updated = await cancelScheduleAdminBlogPost(id, authResult.adminUser);
    return NextResponse.json(
      { success: true, data: updated },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to cancel schedule");
  }
}
