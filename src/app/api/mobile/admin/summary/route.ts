import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (user.role !== "ADMIN") {
    return NextResponse.json({ success: false, error: "Admin access required." }, { status: 403 });
  }

  try {
    const [pendingBlogs, pendingRequests, recentUsers, totals] = await Promise.all([
      prisma.blogPost.findMany({
        where: { status: "PENDING_REVIEW" },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: {
          id: true,
          title: true,
          slug: true,
          wordCount: true,
          status: true,
          createdAt: true,
        },
      }),
      prisma.developerRequest.findMany({
        where: { status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 15,
        include: {
          listing: { select: { id: true, title: true } },
          requestedBy: { select: { name: true } },
        },
      }),
      prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
        },
      }),
      Promise.all([
        prisma.listing.count(),
        prisma.deal.count(),
        prisma.user.count(),
        prisma.blogPost.count({ where: { status: "PENDING_REVIEW" } }),
      ]),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        counts: {
          listings: totals[0],
          deals: totals[1],
          users: totals[2],
          pendingBlogs: totals[3],
          pendingDevRequests: pendingRequests.length,
        },
        pendingBlogs: pendingBlogs.map((b) => ({
          ...b,
          createdAt: b.createdAt.toISOString(),
        })),
        pendingRequests: pendingRequests.map((r) => ({
          id: r.id,
          companyName: r.companyName,
          contactName: r.contactName,
          contactEmail: r.contactEmail,
          listingTitle: r.listing.title,
          requestedBy: r.requestedBy.name,
          createdAt: r.createdAt.toISOString(),
        })),
        recentUsers: recentUsers.map((u) => ({
          ...u,
          createdAt: u.createdAt.toISOString(),
        })),
      },
    });
  } catch (error) {
    console.error("GET /api/mobile/admin/summary error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load admin summary." },
      { status: 500 }
    );
  }
}
