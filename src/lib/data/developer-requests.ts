import "server-only";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { nextUserId } from "@/lib/user-id";
import { createPasswordResetToken, buildResetUrl } from "@/lib/password-reset-tokens";
import { sendDeveloperWelcomeEmail } from "@/lib/email";

export function getPendingDeveloperRequests() {
  return prisma.developerRequest.findMany({
    where: { status: "PENDING" },
    include: {
      listing: { select: { title: true, slug: true } },
      requestedBy: { select: { name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export function getResolvedDeveloperRequests() {
  return prisma.developerRequest.findMany({
    where: { status: { not: "PENDING" } },
    include: {
      listing: { select: { title: true, slug: true } },
      requestedBy: { select: { name: true, email: true } },
    },
    orderBy: { reviewedAt: "desc" },
    take: 20,
  });
}

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function revalidateDeveloperRequestPaths() {
  revalidatePath("/admin/dashboard/developer-requests");
  revalidatePath("/admin/dashboard/listings");
  revalidatePath("/developer/dashboard");
}

/**
 * Approves a PENDING request: creates the developer account, links the listing and sends the
 * invite. Returns false if the request is missing or already decided.
 *
 * Callers must have verified the actor is an admin.
 */
export async function approvePendingDeveloperRequest(
  requestId: number,
  requestHost: string | null
): Promise<boolean> {
  const request = await prisma.developerRequest.findUnique({ where: { id: requestId } });
  if (!request || request.status !== "PENDING") {
    return false;
  }

  const emailTaken = await prisma.user.findUnique({ where: { email: request.contactEmail } });
  if (emailTaken) {
    throw new Error(
      "An account with this email already exists — resolve manually from the Users page."
    );
  }

  const placeholderPasswordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);

  const newDeveloper = await prisma.$transaction(async (tx) => {
    const id = await nextUserId(tx, "DEVELOPER");
    const user = await tx.user.create({
      data: {
        id,
        name: request.contactName,
        email: request.contactEmail,
        passwordHash: placeholderPasswordHash,
        role: "DEVELOPER",
        developerProfile: {
          create: {
            companyName: request.companyName,
            phone: request.contactPhone,
          },
        },
      },
    });

    await tx.developerRequest.update({
      where: { id: requestId },
      data: { status: "APPROVED", createdDeveloperId: user.id, reviewedAt: new Date() },
    });

    await tx.listing.update({
      where: { id: request.listingId },
      data: { developerId: user.id },
    });

    return user;
  });

  const rawToken = await createPasswordResetToken(newDeveloper.id, INVITE_TTL_MS);
  const host = requestHost ?? "";
  const setPasswordUrl = buildResetUrl(host, rawToken);

  await sendDeveloperWelcomeEmail(newDeveloper.email, request.companyName, setPasswordUrl);

  revalidateDeveloperRequestPaths();
  return true;
}

/** Rejects a request. Callers must have verified the actor is an admin. */
export async function rejectDeveloperRequestById(requestId: number, rejectionReason: string | null) {
  await prisma.developerRequest.update({
    where: { id: requestId },
    data: {
      status: "REJECTED",
      rejectionReason,
      reviewedAt: new Date(),
    },
  });

  revalidateDeveloperRequestPaths();
}
