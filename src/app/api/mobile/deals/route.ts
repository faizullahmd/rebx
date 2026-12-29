import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";

import { mobileError } from "@/lib/mobile-api";
import {
  findInquirableListing,
  postDealMessage,
  recordInquiry,
  resolveDealParticipant,
  revalidateDealPaths,
} from "@/lib/data/deal-operations";
import { CustomerInquirySchema } from "@/lib/validation/deal";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const where =
      user.role === "ADMIN"
        ? {}
        : user.role === "AGENT"
          ? { agentId: user.id }
          : user.role === "DEVELOPER"
            ? { listing: { developerId: user.id } }
            : { customerId: user.id };

    const deals = await prisma.deal.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      take: 50,
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            city: true,
            images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true } },
          },
        },
        agent: { select: { id: true, name: true, email: true } },
        customer: { select: { id: true, name: true, email: true } },
        siteVisits: {
          where: { status: { in: ["PENDING", "CONFIRMED"] } },
          orderBy: { date: "asc" },
          take: 1,
          select: {
            id: true,
            date: true,
            timeSlot: true,
            status: true,
            visitType: true,
          },
        },
        _count: { select: { messages: true } },
      },
    });

    return NextResponse.json({
      success: true,
      data: deals.map((d) => ({
        id: d.id,
        stage: d.stage,
        contactName: d.contactName,
        contactEmail: d.contactEmail,
        contactPhone: d.contactPhone,
        message: d.message,
        offerAmount: d.offerAmount !== null ? Number(d.offerAmount) : null,
        messageCount: d._count.messages,
        updatedAt: d.updatedAt.toISOString(),
        listing: {
          id: d.listing.id,
          title: d.listing.title,
          city: d.listing.city,
          imageUrl: d.listing.images[0]?.url ?? null,
        },
        agent: d.agent,
        customer: d.customer,
        nextVisit: d.siteVisits[0]
          ? {
              id: d.siteVisits[0].id,
              date: d.siteVisits[0].date.toISOString().slice(0, 10),
              timeSlot: d.siteVisits[0].timeSlot,
              status: d.siteVisits[0].status,
              visitType: d.siteVisits[0].visitType,
            }
          : null,
      })),
    });
  } catch (error) {
    console.error("GET /api/mobile/deals error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load deals." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const user = await getMobileAuthUser(req);
  if (!user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    const listingId = Number(body?.listingId);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      return mobileError("Valid listingId is required.", 400);
    }

    const parsed = CustomerInquirySchema.safeParse({
      contactPhone: typeof body?.contactPhone === "string" ? body.contactPhone : "",
      message: typeof body?.message === "string" ? body.message : "",
    });
    if (!parsed.success) {
      return mobileError(parsed.error.issues[0]?.message || "Please check your details.", 400);
    }
    const message = parsed.data.message || null;

    const listing = await findInquirableListing(listingId);
    if (!listing) {
      return mobileError("Active listing not found.", 404);
    }

    const host = req.headers.get("host");
    const existingDeal = await prisma.deal.findFirst({
      where: { listingId: listing.id, customerId: user.id },
      orderBy: { createdAt: "desc" },
    });

    if (existingDeal) {
      if (message) {
        const participant = await resolveDealParticipant(user, existingDeal.id);
        const result = await postDealMessage(participant, message, host);
        if (!result.success) {
          return mobileError(("message" in result && result.message) || "Failed to send message.", 400);
        }
      }
      return NextResponse.json({ success: true, data: { id: existingDeal.id, existing: true } });
    }

    const { dealId } = await recordInquiry(
      listing,
      {
        name: user.name,
        email: user.email,
        phone: parsed.data.contactPhone || null,
        message,
        customerId: user.id,
      },
      host
    );
    revalidateDealPaths(listing.slug);

    return NextResponse.json({ success: true, data: { id: dealId, existing: false } }, { status: 201 });
  } catch (error) {
    console.error("POST /api/mobile/deals error:", error);
    return mobileError("Failed to submit inquiry.", 500);
  }
}
