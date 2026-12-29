import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const videos = await prisma.video.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        title: true,
        url: true,
        provider: true,
        videoId: true,
        thumbnailUrl: true,
        createdAt: true,
      },
    });

    return NextResponse.json({
      success: true,
      data: videos.map((v) => ({
        ...v,
        createdAt: v.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("GET /api/mobile/videos error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load videos." },
      { status: 500 }
    );
  }
}
