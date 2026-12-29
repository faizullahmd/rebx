import "server-only";

/**
 * Site visit rules shared by the web server actions and the mobile API.
 *
 * Deliberately NOT a "use server" module: these functions trust the actor they are given.
 * Each caller authenticates first.
 */
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import type { DealActor, DealParticipant } from "@/lib/data/deal-operations";
import {
  BookSiteVisitSchema,
  CancelSiteVisitSchema,
  type BookSiteVisitInput,
  type CancelSiteVisitInput,
} from "@/lib/validation/site-visit";
import { getGoogleMapsDirectionsUrl, formatDisplayAddress } from "@/lib/maps";
import {
  sendSiteVisitRequestEmail,
  sendSiteVisitConfirmedAgentEmail,
  sendSiteVisitCancelledAgentEmail,
} from "@/lib/email";
import { processSiteVisitReminders } from "@/lib/site-visit-reminders";

export type SiteVisitActionResult = {
  success: boolean;
  message: string;
  siteVisit?: {
    id: number;
    date: string;
    timeSlot: string;
    visitType: string;
    status: string;
  };
};

export function revalidateSiteVisitPaths(dealId: number) {
  revalidatePath("/agent/dashboard/site-visits");
  revalidatePath(`/agent/dashboard/deals/${dealId}`);
  revalidatePath("/agent/dashboard/deals");
  revalidatePath("/agent/dashboard");
  revalidatePath(`/customer/dashboard/chat/${dealId}`);
  revalidatePath(`/customer/dashboard/deals/${dealId}`);
  revalidatePath("/customer/dashboard");
}

/**
 * Books a PENDING visit. The caller decides who may book: the web allows only the customer,
 * the mobile app also lets the agent schedule on a customer's behalf.
 */
export async function bookVisitForParticipant(
  { user, deal, participantRole }: DealParticipant,
  rawData: BookSiteVisitInput
): Promise<SiteVisitActionResult> {
  const dealId = deal.id;
  const byCustomer = participantRole === "CUSTOMER";
  const customerId = byCustomer ? user.id : deal.customerId;
  if (!customerId) {
    return { success: false, message: "This lead has no customer account yet." };
  }

  try {
    // 2. Validate input
    const parsed = BookSiteVisitSchema.safeParse(rawData);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return {
        success: false,
        message: issue?.message || "Invalid booking details.",
      };
    }

    const { date, timeSlot, visitType, notes } = parsed.data;

    // Parse date ensuring clean YYYY-MM-DD
    const dateObj = new Date(date);
    if (Number.isNaN(dateObj.getTime())) {
      return {
        success: false,
        message: "Invalid date provided.",
      };
    }

    // Normalised date for MySQL DATE column
    const normalizedDate = new Date(
      Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate())
    );

    // 3. Prevent conflicting / duplicate appointments
    // a) Check if customer already has a pending or confirmed site visit on this date & timeSlot for this deal
    const existingCustomerVisit = await prisma.siteVisit.findFirst({
      where: {
        dealId,
        date: normalizedDate,
        timeSlot,
        status: { in: ["PENDING", "CONFIRMED"] },
      },
    });

    if (existingCustomerVisit) {
      return {
        success: false,
        message:
          "You already have a site visit booked for this property at this date and time slot.",
      };
    }

    // b) Check if the listing agent already has a confirmed appointment at this slot on the same date
    const agentConflict = await prisma.siteVisit.findFirst({
      where: {
        agentId: deal.agentId,
        date: normalizedDate,
        timeSlot,
        status: "CONFIRMED",
      },
    });

    if (agentConflict) {
      return {
        success: false,
        message:
          "This time slot is already confirmed with the agent. Please choose a different slot.",
      };
    }

    // 4. Format visit type label for notifications & messages
    const visitTypeLabel = visitType === "VIRTUAL" ? "Virtual Tour" : "In-Person Visit";
    const formattedDate = new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
    }).format(dateObj);

    // 5. Database transaction
    const [siteVisit] = await prisma.$transaction(async (tx) => {
      // Create SiteVisit record
      const sv = await tx.siteVisit.create({
        data: {
          dealId,
          listingId: deal.listingId,
          customerId,
          agentId: deal.agentId,
          date: normalizedDate,
          timeSlot,
          visitType,
          status: "PENDING",
          notes: notes && notes.trim().length > 0 ? notes.trim() : null,
        },
      });

      // Update deal stage to VIEWING_SCHEDULED if not already further along
      const currentStage = deal.stage;
      const canUpdateStage =
        currentStage === "NEW" || currentStage === "CONTACTED";

      if (canUpdateStage) {
        await tx.deal.update({
          where: { id: dealId },
          data: {
            stage: "VIEWING_SCHEDULED",
            updatedAt: new Date(),
          },
        });

        // Add stage transition event to thread
        await tx.dealMessage.create({
          data: {
            dealId,
            senderRole: "SYSTEM",
            type: "EVENT",
            text: "Stage changed to Viewing scheduled",
          },
        });
      }

      // Add conversation record showing customer requested visit
      await tx.dealMessage.create({
        data: {
          dealId,
          senderRole: byCustomer ? "CUSTOMER" : "AGENT",
          senderId: user.id,
          type: "MESSAGE",
          text: `${byCustomer ? "Hi, I booked" : "I scheduled"} a ${visitTypeLabel} for ${formattedDate} at ${timeSlot}.${
            notes && notes.trim() ? `\n\nNotes: ${notes.trim()}` : ""
          }`,
          agentReadAt: byCustomer ? null : new Date(),
          customerReadAt: byCustomer ? new Date() : null,
        },
      });

      return [sv];
    });

    revalidateSiteVisitPaths(dealId);

    // 6. Notify assigned listing agent about the new site visit request
    try {
      const listing = await prisma.listing.findUnique({
        where: { id: deal.listingId },
        include: {
          agent: { select: { id: true, name: true, email: true } },
        },
      });

      const agentEmail = deal.agent?.email || listing?.agent?.email;
      // An agent scheduling their own visit does not need to be told about it.
      if (agentEmail && user.id !== deal.agentId) {
        const siteUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
        const addressString = listing ? formatDisplayAddress(listing) : "";
        const directionsUrl = listing ? getGoogleMapsDirectionsUrl(listing) : "";

        sendSiteVisitRequestEmail(agentEmail, {
          agentName: deal.agent?.name || listing?.agent?.name || "Agent",
          listingTitle: listing?.title || deal.listing.title,
          contactName: deal.contactName || user.name || "Client",
          contactEmail: deal.contactEmail || user.email || "",
          contactPhone: deal.contactPhone || null,
          visitDate: formattedDate,
          visitTime: timeSlot,
          timeSlot: timeSlot,
          visitType: visitTypeLabel,
          propertyAddress: addressString,
          directionsUrl: directionsUrl,
          message: notes && notes.trim().length > 0 ? notes.trim() : null,
          dealUrl: `${siteUrl}/agent/dashboard/deals/${dealId}`,
          listingUrl: listing ? `${siteUrl}/listings/${listing.slug}` : undefined,
        }).catch((err) => console.error("[Site Visit Request Email Error]:", err));
      }
    } catch (emailErr) {
      console.error("[Site Visit Request Email Dispatch Error]:", emailErr);
    }

    return {
      success: true,
      message: `Your ${visitTypeLabel.toLowerCase()} has been booked for ${formattedDate} at ${timeSlot}.`,
      siteVisit: {
        id: siteVisit.id,
        date: date,
        timeSlot: siteVisit.timeSlot,
        visitType: siteVisit.visitType,
        status: siteVisit.status,
      },
    };
  } catch (error) {
    console.error("Error booking site visit:", error);
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "An unexpected error occurred while booking the site visit.",
    };
  }
}

/** Confirms a PENDING visit. Only the assigned agent or an admin may do this. */
export async function confirmVisit(user: DealActor, siteVisitId: number): Promise<SiteVisitActionResult> {
  try {
    // 1. Fetch site visit
    const siteVisit = await prisma.siteVisit.findUnique({
      where: { id: siteVisitId },
      include: {
        deal: true,
        listing: true,
        agent: true,
        customer: true,
      },
    });

    if (!siteVisit) {
      return { success: false, message: "Site visit not found." };
    }

    // 2. Strict authorization: must be the assigned agent or admin
    if (user.role !== "ADMIN" && siteVisit.agentId !== user.id) {
      return {
        success: false,
        message: "You are not authorized to manage this site visit.",
      };
    }

    // 3. Re-check status: must be PENDING
    if (siteVisit.status === "CONFIRMED") {
      return { success: false, message: "This site visit is already confirmed." };
    }
    if (siteVisit.status === "CANCELLED") {
      return {
        success: false,
        message: "Cannot confirm a visit that has been cancelled.",
      };
    }
    if (siteVisit.status === "COMPLETED") {
      return {
        success: false,
        message: "This site visit has already been completed.",
      };
    }

    // 4. Check for conflicting confirmed appointments for this agent at the same slot
    const agentConflict = await prisma.siteVisit.findFirst({
      where: {
        agentId: siteVisit.agentId,
        date: siteVisit.date,
        timeSlot: siteVisit.timeSlot,
        status: "CONFIRMED",
        id: { not: siteVisitId },
      },
    });

    if (agentConflict) {
      return {
        success: false,
        message:
          "You already have another confirmed appointment at this date and time slot. Please reschedule before confirming.",
      };
    }

    const formattedDate = new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
    }).format(new Date(siteVisit.date));
    const visitTypeLabel =
      siteVisit.visitType === "VIRTUAL" ? "Virtual Tour" : "In-Person Visit";

    // 5. Update transaction
    await prisma.$transaction(async (tx) => {
      await tx.siteVisit.update({
        where: { id: siteVisitId },
        data: {
          status: "CONFIRMED",
          updatedAt: new Date(),
        },
      });

      // Post update in deal conversation thread
      await tx.dealMessage.create({
        data: {
          dealId: siteVisit.dealId,
          senderRole: "AGENT",
          senderId: user.id,
          type: "EVENT",
          text: `Site visit confirmed by agent for ${formattedDate} (${siteVisit.timeSlot}) - ${visitTypeLabel}.`,
        },
      });
    });

    revalidateSiteVisitPaths(siteVisit.dealId);

    // Send confirmation email to agent using new email template
    if (siteVisit.agent?.email) {
      const siteUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
      const addressString = formatDisplayAddress(siteVisit.listing);
      const directionsUrl = getGoogleMapsDirectionsUrl(siteVisit.listing);

      sendSiteVisitConfirmedAgentEmail(siteVisit.agent.email, {
        agentName: siteVisit.agent.name || "Agent",
        clientName: siteVisit.deal.contactName || siteVisit.customer?.name || "Client",
        contactName: siteVisit.deal.contactName || siteVisit.customer?.name || "Client",
        clientEmail: siteVisit.deal.contactEmail || siteVisit.customer?.email,
        clientPhone: siteVisit.deal.contactPhone || null,
        listingTitle: siteVisit.listing.title,
        propertyAddress: addressString,
        visitDate: formattedDate,
        timeSlot: siteVisit.timeSlot,
        visitTime: siteVisit.timeSlot,
        visitType: visitTypeLabel,
        dealUrl: `${siteUrl}/agent/dashboard/deals/${siteVisit.dealId}`,
        directionsUrl,
      }).catch((err) => console.error("[Site Visit Confirmation Email Error]:", err));
    }

    // Automatically evaluate reminder windows so near-term appointments (e.g. today in 1-2 hours) get reminded immediately
    processSiteVisitReminders().catch((err) =>
      console.error("[Post-Confirmation Reminder Check Error]:", err)
    );

    return {
      success: true,
      message: `Site visit for ${formattedDate} (${siteVisit.timeSlot}) confirmed successfully.`,
      siteVisit: {
        id: siteVisit.id,
        date: siteVisit.date.toISOString(),
        timeSlot: siteVisit.timeSlot,
        visitType: siteVisit.visitType,
        status: "CONFIRMED",
      },
    };
  } catch (error) {
    console.error("Error confirming site visit:", error);
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "An unexpected error occurred while confirming the site visit.",
    };
  }
}

/** Cancels a visit that is neither cancelled nor completed. */
export async function cancelVisit(
  user: DealActor,
  siteVisitId: number,
  rawData?: CancelSiteVisitInput,
  options: { allowCustomer?: boolean } = {}
): Promise<SiteVisitActionResult> {
  try {
    // 1. Fetch site visit
    const siteVisit = await prisma.siteVisit.findUnique({
      where: { id: siteVisitId },
      include: {
        deal: true,
        listing: true,
        agent: true,
        customer: true,
      },
    });

    if (!siteVisit) {
      return { success: false, message: "Site visit not found." };
    }

    // 2. Strict authorization: must be the assigned agent or admin
    const isStaff = user.role === "ADMIN" || siteVisit.agentId === user.id;
    const byClient = !isStaff && options.allowCustomer === true && siteVisit.customerId === user.id;
    if (!isStaff && !byClient) {
      return {
        success: false,
        message: "You are not authorized to cancel this site visit.",
      };
    }

    // 3. Status checks: cannot cancel already CANCELLED or COMPLETED visits
    if (siteVisit.status === "CANCELLED") {
      return { success: false, message: "This site visit is already cancelled." };
    }
    if (siteVisit.status === "COMPLETED") {
      return {
        success: false,
        message: "Cannot cancel a completed site visit.",
      };
    }

    // 4. Validate input
    const parsed = CancelSiteVisitSchema.safeParse(rawData || {});
    const reason = parsed.success && parsed.data.reason ? parsed.data.reason.trim() : "";

    const formattedDate = new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
    }).format(new Date(siteVisit.date));

    // Append cancellation entry to notes
    const cancelNoteEntry = `[Cancelled by ${byClient ? "client" : "agent"} on ${new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date())}]${reason ? ` Reason: ${reason}` : ""}`;

    const updatedNotes = siteVisit.notes
      ? `${siteVisit.notes}\n${cancelNoteEntry}`
      : cancelNoteEntry;

    // 5. Update transaction
    await prisma.$transaction(async (tx) => {
      await tx.siteVisit.update({
        where: { id: siteVisitId },
        data: {
          status: "CANCELLED",
          notes: updatedNotes,
          updatedAt: new Date(),
        },
      });

      // Post update in deal conversation thread
      await tx.dealMessage.create({
        data: {
          dealId: siteVisit.dealId,
          senderRole: byClient ? "CUSTOMER" : "AGENT",
          senderId: user.id,
          type: "EVENT",
          text: `Site visit for ${formattedDate} (${siteVisit.timeSlot}) was cancelled by ${byClient ? "the client" : "agent"}.${
            reason ? ` Reason: ${reason}` : ""
          }`,
        },
      });
    });

    revalidateSiteVisitPaths(siteVisit.dealId);

    if (siteVisit.agent?.email) {
      const siteUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
      const addressString = formatDisplayAddress(siteVisit.listing);
      sendSiteVisitCancelledAgentEmail(siteVisit.agent.email, {
        agentName: siteVisit.agent.name || "Agent",
        clientName: siteVisit.deal.contactName || siteVisit.customer?.name || "Client",
        contactName: siteVisit.deal.contactName || siteVisit.customer?.name || "Client",
        listingTitle: siteVisit.listing.title,
        propertyAddress: addressString,
        visitDate: formattedDate,
        timeSlot: siteVisit.timeSlot,
        visitTime: siteVisit.timeSlot,
        updatedBy: user.role === "CUSTOMER" ? (siteVisit.deal.contactName || "Client") : (siteVisit.agent.name || "Agent"),
        showingReason: reason || undefined,
        dealUrl: `${siteUrl}/agent/dashboard/deals/${siteVisit.dealId}`,
      }).catch((err) => console.error("[Site Visit Cancel Email Error]:", err));
    }

    return {
      success: true,
      message: "Site visit has been cancelled.",
      siteVisit: {
        id: siteVisit.id,
        date: siteVisit.date.toISOString(),
        timeSlot: siteVisit.timeSlot,
        visitType: siteVisit.visitType,
        status: "CANCELLED",
      },
    };
  } catch (error) {
    console.error("Error cancelling site visit:", error);
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "An unexpected error occurred while cancelling the site visit.",
    };
  }
}
