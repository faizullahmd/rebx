import { NextResponse } from "next/server";
import { getPublishedBlogPosts } from "@/lib/data/blog";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const page = Number(searchParams.get("page") || "1");
    const pageSize = Number(searchParams.get("limit") || "12");
    const q = searchParams.get("q") || undefined;
    const tag = searchParams.get("tag") || undefined;

    const result = await getPublishedBlogPosts({
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 12,
      q,
      tag,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error("GET /api/blog error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to fetch blog articles" },
      { status: 500 }
    );
  }
}
