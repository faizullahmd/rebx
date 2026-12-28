import { NextResponse } from "next/server";
import { blogAdminErrorResponse, requireAdminApi } from "@/lib/blog/admin-auth";
import { createManualBlogPost } from "@/lib/blog/manual";
import { MAX_MANUAL_JSON_BYTES } from "@/lib/blog/schemas";

export const dynamic = "force-dynamic";
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(req: Request) {
  const authResult = await requireAdminApi();
  if (authResult.errorResponse) return authResult.errorResponse;

  try {
    const rawText = await req.text();
    if (!rawText.trim()) {
      return NextResponse.json(
        { success: false, error: "Request body cannot be empty." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (Buffer.byteLength(rawText, "utf8") > MAX_MANUAL_JSON_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error: `JSON payload exceeds maximum size of ${MAX_MANUAL_JSON_BYTES} bytes.`,
        },
        { status: 413, headers: NO_STORE_HEADERS }
      );
    }

    let parsedBody: unknown;
    try {
      const cleaned = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      parsedBody = JSON.parse(cleaned);
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON syntax. Please check your JSON formatting." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const created = await createManualBlogPost(parsedBody, authResult.adminUser);
    return NextResponse.json(
      { success: true, data: created },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return blogAdminErrorResponse(error, "Failed to create manual blog article");
  }
}
