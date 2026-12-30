import { NextResponse } from "next/server";
import { getLocationSuggestions } from "@/lib/data/listings";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const rawQ = searchParams.get("q");
    if (rawQ && rawQ.length > 100) {
      return NextResponse.json(
        { success: false, error: "Search query is too long." },
        { status: 400 }
      );
    }
    const q = rawQ?.trim() || undefined;
    const { cities, localities } = await getLocationSuggestions(q, 12);

    return NextResponse.json({
      success: true,
      data: { cities, localities },
    });
  } catch (error) {
    console.error("GET /api/mobile/listings/suggestions error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load location suggestions." },
      { status: 500 }
    );
  }
}
