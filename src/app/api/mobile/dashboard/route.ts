import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    if (user.role === "ADMIN") {
      const [listings, deals, users] = await Promise.all([
        prisma.listing.count(),
        prisma.deal.count(),
        prisma.user.count(),
      ]);
      return NextResponse.json({
        success: true,
        data: {
          stats: [
            { label: "Listings", value: String(listings) },
            { label: "Deals", value: String(deals) },
            { label: "Users", value: String(users) },
          ],
        },
      });
    }

    if (user.role === "AGENT") {
      const [listings, deals, visits] = await Promise.all([
        prisma.listing.count({ where: { agentId: user.id } }),
        prisma.deal.count({ where: { agentId: user.id } }),
        prisma.siteVisit.count({
          where: { agentId: user.id, status: { in: ["PENDING", "CONFIRMED"] } },
        }),
      ]);
      return NextResponse.json({
        success: true,
        data: {
          stats: [
            { label: "My Listings", value: String(listings) },
            { label: "Active Deals", value: String(deals) },
            { label: "Site Visits", value: String(visits) },
          ],
        },
      });
    }

    if (user.role === "DEVELOPER") {
      const [projects, deals] = await Promise.all([
        prisma.listing.count({ where: { developerId: user.id } }),
        prisma.deal.count({ where: { listing: { developerId: user.id } } }),
      ]);
      return NextResponse.json({
        success: true,
        data: {
          stats: [
            { label: "Projects", value: String(projects) },
            { label: "Deals", value: String(deals) },
          ],
        },
      });
    }

    // CUSTOMER
    const [shortlisted, deals, visits] = await Promise.all([
      prisma.shortlist.count({ where: { customerId: user.id } }),
      prisma.deal.count({ where: { customerId: user.id } }),
      prisma.siteVisit.count({
        where: { customerId: user.id, status: { in: ["PENDING", "CONFIRMED"] } },
      }),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        stats: [
          { label: "Saved", value: String(shortlisted) },
          { label: "My Deals", value: String(deals) },
          { label: "Visits", value: String(visits) },
        ],
      },
    });
  } catch (error) {
    console.error("GET /api/mobile/dashboard error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load dashboard summary." },
      { status: 500 }
    );
  }
}
