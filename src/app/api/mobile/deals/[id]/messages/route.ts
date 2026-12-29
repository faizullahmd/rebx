import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMobileAuthUser } from "@/lib/mobile-auth";
import { loadMobileDealParticipant, mobileError } from "@/lib/mobile-api";
import { makeDealOffer, postDealMessage } from "@/lib/data/deal-operations";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getMobileAuthUser(req);
  if (!user) return mobileError("Unauthorized", 401);

  try {
    const { id } = await context.params;
    const { participant, errorResponse } = await loadMobileDealParticipant(user, Number(id));
    if (errorResponse) return errorResponse;

    const body = await req.json().catch(() => null);
    const isOffer = body?.type === "OFFER";
    const text = typeof body?.text === "string" ? body.text : "";
    const host = req.headers.get("host");

    const result = isOffer
      ? await makeDealOffer(participant, Number(body?.amount), body?.expiry ?? "none", text, undefined, host)
      : await postDealMessage(participant, text, host);
    if (!result.success) {
      return mobileError(("message" in result && result.message) || "Failed to send message.", 400);
    }

    const created = await prisma.dealMessage.findFirstOrThrow({
      where: { dealId: participant.deal.id, senderId: user.id, type: isOffer ? "OFFER" : "MESSAGE" },
      orderBy: { id: "desc" },
      include: { sender: { select: { name: true } } },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: created.id,
          senderRole: created.senderRole,
          senderId: created.senderId,
          senderName: created.sender?.name ?? created.senderRole,
          type: created.type,
          text: created.text,
          amount: created.amount !== null ? Number(created.amount) : null,
          offerStatus: created.offerStatus ?? null,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/mobile/deals/[id]/messages error:", error);
    return mobileError("Failed to send message.", 500);
  }
}
