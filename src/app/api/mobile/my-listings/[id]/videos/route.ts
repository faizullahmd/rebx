import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

function canManage(
  user: { id: number; role: string },
  listing: { agentId: number; developerId: number | null }
): boolean {
  if (user.role === "ADMIN") return true;
  if (user.role === "AGENT" && listing.agentId === user.id) return true;
  if (user.role === "DEVELOPER" && listing.developerId === user.id) return true;
  return false;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const listingId = Number(id);
  const listing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { id: true, agentId: true, developerId: true },
  });
  if (!listing) {
    return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
  }
  if (!canManage(user, listing)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const url = typeof body?.url === "string" ? body.url.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() || null : null;
  if (!url.startsWith("https://") && !url.startsWith("http://")) {
    return NextResponse.json(
      { success: false, error: "Please enter a valid http/https video URL." },
      { status: 400 }
    );
  }

  const video = await prisma.listingVideo.create({
    data: { listingId, url, title },
    select: { id: true, url: true, title: true },
  });

  return NextResponse.json({ success: true, data: video }, { status: 201 });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const listingId = Number(id);
  const listing = await prisma.listing.findUnique({
    where: { id: listingId },
    select: { id: true, agentId: true, developerId: true },
  });
  if (!listing) {
    return NextResponse.json({ success: false, error: "Listing not found." }, { status: 404 });
  }
  if (!canManage(user, listing)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const videoId = Number(body?.videoId);
  if (!Number.isInteger(videoId) || videoId <= 0) {
    return NextResponse.json({ success: false, error: "Valid videoId is required." }, { status: 400 });
  }

  await prisma.listingVideo.deleteMany({ where: { id: videoId, listingId } });
  return NextResponse.json({ success: true, data: { deleted: true, videoId } });
}
