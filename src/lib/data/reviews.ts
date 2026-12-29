import "server-only";

import { z } from "zod";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Shared by the web action and the mobile API, so both apply the same rules. Callers
// must pass a signed-in user they have already authenticated.

const subRating = z.number().min(1).max(5).optional();

const ReviewSchema = z.object({
  rating: z.coerce.number().int().min(1, "Choose a rating from 1 to 5.").max(5, "Choose a rating from 1 to 5."),
  comment: z
    .string({ error: "Please enter your review comment." })
    .trim()
    .min(5, "Please write at least 5 characters for your review.")
    .max(2000, "Please keep your review under 2000 characters."),
  communicationRating: subRating,
  localKnowledgeRating: subRating,
  negotiationRating: subRating,
});

export type SubmitReviewResult =
  | { success: true; review: { id: number; name: string; role: string | null; rating: number; comment: string; createdAt: Date; isVerified: boolean } }
  | { success: false; error: string; status: number };

/** Saves a review for an admin to verify. It stays hidden until then. */
export async function submitReview(
  user: { id: number; name: string; role: Role },
  target: { agentId: number; listingId?: number | null },
  input: unknown,
): Promise<SubmitReviewResult> {
  const fail = (error: string, status: number) => ({ success: false as const, error, status });

  if (user.role !== "CUSTOMER") return fail("Only customers can write reviews.", 403);

  const parsed = ReviewSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message, 400);

  const { agentId } = target;
  const listingId = target.listingId ?? null;
  if (listingId !== null) {
    const listing = await prisma.listing.findFirst({ where: { id: listingId, agentId }, select: { id: true } });
    if (!listing) return fail("Listing not found.", 404);
  } else {
    const agent = await prisma.user.findFirst({ where: { id: agentId, role: "AGENT" }, select: { id: true } });
    if (!agent) return fail("Agent not found.", 404);
  }

  const bought = await prisma.deal.findFirst({
    where: { agentId, customerId: user.id, stage: "CLOSED_WON" },
    select: { id: true },
  });

  const { rating, comment, communicationRating, localKnowledgeRating, negotiationRating } = parsed.data;
  const review = await prisma.review.create({
    data: {
      name: user.name,
      role: bought ? "Verified Buyer" : "Customer",
      rating,
      comment,
      communicationRating: communicationRating ?? rating,
      localKnowledgeRating: localKnowledgeRating ?? rating,
      negotiationRating: negotiationRating ?? rating,
      isVerified: false,
      agentId,
      listingId,
    },
    select: { id: true, name: true, role: true, rating: true, comment: true, createdAt: true, isVerified: true },
  });

  return { success: true, review };
}
