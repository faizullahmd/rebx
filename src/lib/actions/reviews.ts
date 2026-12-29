"use server";

import { auth } from "@/auth";
import { revalidatePath } from "next/cache";
import { submitReview } from "@/lib/data/reviews";

export interface SubmitReviewInput {
  agentId: number;
  listingId?: number | null;
  rating: number;
  comment: string;
  communicationRating?: number;
  localKnowledgeRating?: number;
  negotiationRating?: number;
}

export async function submitAgentReview(input: SubmitReviewInput) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false as const, error: "Please log in as a customer to write a review." };
    }

    const result = await submitReview(
      { id: Number(session.user.id), name: session.user.name, role: session.user.role },
      { agentId: input.agentId, listingId: input.listingId },
      input,
    );
    if (!result.success) return { success: false as const, error: result.error };

    revalidatePath("/admin/dashboard/reviews");
    return { success: true as const };
  } catch (err) {
    console.error("Failed to submit review:", err);
    return { success: false as const, error: "Failed to submit review. Please try again." };
  }
}
