import { NextRequest, NextResponse } from "next/server";
import { verifyCronAuthHeaders } from "@/lib/site-visit-reminders";
import { runDailyBlogCron } from "@/lib/blog/daily-cron";

export const dynamic = "force-dynamic";

function verifyCronAuth(req: NextRequest): boolean {
  return verifyCronAuthHeaders({
    authHeader: req.headers.get("authorization"),
    configuredSecret: process.env.CRON_SECRET,
    isProduction: process.env.NODE_ENV === "production",
  });
}

export async function GET(req: NextRequest) {
  if (!verifyCronAuth(req)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized. Valid CRON_SECRET required." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const result = await runDailyBlogCron();
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("GET /api/cron/daily-blog error:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Daily blog cron execution failed.",
      },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
