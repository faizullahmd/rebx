"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, requireUser } from "@/lib/session";
import { forgetInquirer, readInquirySession, rememberInquiry } from "@/lib/inquiry-session";
import {
  sendNewLeadNotification,
  sendLeadOptedOutEmail,
  sendSiteVisitRequestEmail,
  sendShowingStatusEmail,
  sendDealOfferExpiredEmail,
} from "@/lib/email";
import { formatListingPrice } from "@/lib/price";
import { PrivateNoteSchema, type ExpiryOption } from "@/lib/validation/deal-message";
import {
  CustomerInquirySchema,
  InquiryFormSchema,
  ManualDealSchema,
  DEAL_STAGE_LABELS,
  type InquiryFormState,
  type UpdateDealState,
} from "@/lib/validation/deal";
import { notifyAgentNewLead } from "@/lib/whatsapp";
import type { DealStage } from "@prisma/client";
import {
  revalidateDealPaths,
  findInquirableListing,
  recordInquiry,
  resolveDealParticipant,
  postDealMessage,
  makeDealOffer,
  acceptOffer,
  rejectOffer,
  applyDealUpdate,
} from "@/lib/data/deal-operations";

function formValues(formData: FormData): Record<string, string> {
  return Object.fromEntries([...formData].filter(([, v]) => typeof v === "string")) as Record<string, string>;
}

export async function createInquiry(
  listingId: number,
  _prevState: InquiryFormState,
  formData: FormData
): Promise<InquiryFormState> {
  const listing = await findInquirableListing(listingId);
  if (!listing) {
    return { message: "This listing is no longer accepting inquiries." };
  }

  const session = await auth();
  const isCustomer = session?.user?.role === "CUSTOMER";

  let contact: { name: string; email: string; phone: string | null; message: string | null; customerId?: number };

  if (isCustomer) {
    const validatedFields = CustomerInquirySchema.safeParse(Object.fromEntries(formData));
    if (!validatedFields.success) {
      return { errors: validatedFields.error.flatten().fieldErrors, values: formValues(formData) };
    }
    contact = {
      name: session!.user.name,
      email: session!.user.email,
      phone: validatedFields.data.contactPhone || null,
      message: validatedFields.data.message || null,
      customerId: Number(session!.user.id),
    };
  } else {
    const validatedFields = InquiryFormSchema.safeParse(Object.fromEntries(formData));
    if (!validatedFields.success) {
      return { errors: validatedFields.error.flatten().fieldErrors, values: formValues(formData) };
    }
    contact = {
      name: validatedFields.data.contactName,
      email: validatedFields.data.contactEmail,
      phone: validatedFields.data.contactPhone || null,
      message: validatedFields.data.message || null,
    };
  }

  const { isNewAccountCreated } = await recordInquiry(listing, contact, (await headers()).get("host"));
  // Clear any visitor session so refreshing always shows the fresh form.
  await forgetInquirer();

  if (isNewAccountCreated) {
    return {
      message:
        "Thanks! The listing agent will be in touch soon. We've created an account for you — please check your email to set your password and access your dashboard.",
    };
  }

  return { message: "Thanks! The listing agent will be in touch soon." };
}

/** One-click "I'm Interested": reuses the details the visitor already gave in this session. */
export async function expressInterest(
  listingId: number,
  _prevState: InquiryFormState
): Promise<InquiryFormState> {
  const listing = await findInquirableListing(listingId);
  if (!listing) return { message: "This listing is no longer accepting inquiries." };

  const remembered = await readInquirySession();
  if (remembered.listings.includes(listingId)) {
    return { message: "You've already shown interest in this property." };
  }

  const session = await auth();
  const isCustomer = session?.user?.role === "CUSTOMER";
  const name = isCustomer ? session!.user.name : remembered.name;
  const email = isCustomer ? session!.user.email : remembered.email;
  if (!name || !email) {
    return { message: "Please fill in the form so the agent knows how to reach you." };
  }

  const { isNewAccountCreated } = await recordInquiry(listing, {
    name,
    email,
    phone: remembered.phone ?? null,
    message: null,
    ...(isCustomer ? { customerId: Number(session!.user.id) } : {}),
  }, (await headers()).get("host"));
  await rememberInquiry({}, listingId);

  if (isNewAccountCreated) {
    return {
      message:
        "Thanks! We've let the agent know you're interested. An account has also been created for you — check your email to set your password.",
    };
  }

  return { message: "Thanks! The listing agent will be in touch soon." };
}

/** "Not you?": drops the saved contact details so the full form is shown again. */
export async function forgetSavedDetails(): Promise<void> {
  await forgetInquirer();
}

export async function createManualDeal(
  _prevState: InquiryFormState,
  formData: FormData
): Promise<InquiryFormState> {
  const agent = await requireRole("AGENT");

  const validatedFields = ManualDealSchema.safeParse(Object.fromEntries(formData));
  if (!validatedFields.success) {
    return { errors: validatedFields.error.flatten().fieldErrors };
  }

  const { listingId, contactName, contactEmail, contactPhone, message } = validatedFields.data;

  const listing = await prisma.listing.findUnique({ where: { id: listingId } });
  if (!listing || listing.agentId !== agent.id) {
    return { message: "You can only add leads to your own listings." };
  }

  const existingCustomer = await prisma.user.findFirst({
    where: { email: contactEmail, role: "CUSTOMER" },
    select: { id: true },
  });

  const deal = await prisma.deal.create({
    data: {
      listingId,
      agentId: agent.id,
      ...(existingCustomer ? { customerId: existingCustomer.id } : {}),
      contactName,
      contactEmail,
      contactPhone: contactPhone || null,
      message: message || null,
    },
  });

  if (message?.trim()) {
    await prisma.dealMessage.create({
      data: {
        dealId: deal.id,
        senderRole: "AGENT",
        senderId: agent.id,
        type: "MESSAGE",
        text: message.trim(),
        agentReadAt: new Date(),
        customerReadAt: null,
      },
    });
  }

  revalidateDealPaths(listing.slug);
  redirect(`/agent/dashboard/deals/${deal.id}`);
}

export async function updateDeal(
  dealId: number,
  _prevState: UpdateDealState,
  formData: FormData
): Promise<UpdateDealState> {
  const user = await requireUser();
  return applyDealUpdate(user, dealId, Object.fromEntries(formData), (await headers()).get("host"));
}

export async function optOutLead(dealId: number, reason?: string) {
  const user = await requireUser();

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    include: {
      listing: {
        include: {
          agent: { select: { id: true, name: true, email: true } },
        },
      },
    },
  });
  if (!deal) throw new Error("Lead not found.");
  if (user.role !== "ADMIN" && deal.agentId !== user.id) {
    throw new Error("You are not allowed to update this lead.");
  }

  const optOutNote = reason
    ? `[Opted Out]: ${reason}`
    : "[Opted Out]: Lead unsubscribed from communications.";
  const updatedNotes = [deal.notes, optOutNote].filter(Boolean).join("\n");

  await prisma.deal.update({
    where: { id: dealId },
    data: {
      stage: "CLOSED_LOST",
      notes: updatedNotes,
      closedAt: new Date(),
    },
  });

  const host = (await headers()).get("host") ?? "";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${deal.id}`;

  await sendLeadOptedOutEmail(deal.listing.agent.email, {
    agentName: deal.listing.agent.name,
    contactName: deal.contactName,
    contactEmail: deal.contactEmail,
    listingTitle: deal.listing.title,
    dealUrl,
    reason: reason || "Customer requested to opt out of further communications.",
  });

  revalidateDealPaths(deal.listing.slug);
  revalidatePath(`/agent/dashboard/deals/${dealId}`);
}

export async function requestSiteVisit(
  listingId: number,
  data: {
    name: string;
    email: string;
    phone?: string | null;
    visitDate?: string | null;
    visitTime?: string | null;
    message?: string | null;
  }
) {
  const listing = await findInquirableListing(listingId);
  if (!listing) {
    throw new Error("This listing is no longer accepting inquiries.");
  }

  // Public entry point: apply the same contact rules as the inquiry form.
  const contact = InquiryFormSchema.pick({ contactName: true, contactEmail: true, contactPhone: true }).safeParse({
    contactName: data.name,
    contactEmail: data.email,
    contactPhone: data.phone ?? "",
  });
  if (!contact.success) {
    throw new Error(Object.values(contact.error.flatten().fieldErrors).flat()[0] ?? "Please check your contact details.");
  }

  const visitNote = [
    data.visitDate ? `Date: ${data.visitDate}` : null,
    data.visitTime ? `Time: ${data.visitTime}` : null,
    data.message ? `Notes: ${data.message}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const existingCustomer = await prisma.user.findFirst({
    where: { email: data.email, role: "CUSTOMER" },
    select: { id: true },
  });

  const deal = await prisma.deal.create({
    data: {
      listingId: listing.id,
      agentId: listing.agentId,
      stage: "VIEWING_SCHEDULED",
      ...(existingCustomer ? { customerId: existingCustomer.id } : {}),
      contactName: data.name,
      contactEmail: data.email,
      contactPhone: data.phone || null,
      message: visitNote || "Requested a site visit.",
    },
  });

  await prisma.dealMessage.create({
    data: {
      dealId: deal.id,
      senderRole: "CUSTOMER",
      senderId: existingCustomer?.id ?? null,
      type: "MESSAGE",
      text: `📅 Scheduled Site Visit: ${visitNote || "Requested a site visit."}`,
      agentReadAt: null,
      customerReadAt: new Date(),
    },
  });

  const host = (await headers()).get("host") ?? "";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${deal.id}`;
  const listingUrl = `${protocol}://${host}/listings/${listing.slug}`;

  if (listing.agent?.email) {
    await sendSiteVisitRequestEmail(listing.agent.email, {
      agentName: listing.agent.name,
      listingTitle: listing.title,
      contactName: data.name,
      contactEmail: data.email,
      contactPhone: data.phone,
      visitDate: data.visitDate,
      visitTime: data.visitTime,
      message: data.message,
      dealUrl,
      listingUrl,
    });
  }

  revalidateDealPaths(listing.slug);
  return { success: true, dealId: deal.id };
}

export async function updateShowingStatus(
  dealId: number,
  status: "Confirmed" | "Rescheduled" | "Cancelled",
  options?: {
    updatedBy?: "the client" | "the seller" | string | null;
    visitDate?: string | null;
    visitTime?: string | null;
    reason?: string | null;
  }
) {
  const user = await requireUser();

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    include: {
      listing: {
        include: {
          agent: { select: { id: true, name: true, email: true } },
        },
      },
    },
  });

  if (!deal) {
    throw new Error("Deal not found.");
  }

  const updateData: any = {};
  if (status === "Confirmed" || status === "Rescheduled") {
    updateData.stage = "VIEWING_SCHEDULED";
  } else if (status === "Cancelled") {
    updateData.stage = "CLOSED_LOST";
  }

  if (options?.reason || options?.visitDate) {
    const summary = `Showing ${status}${options.updatedBy ? ` by ${options.updatedBy}` : ""}${options.visitDate ? ` on ${options.visitDate}` : ""}${options.visitTime ? ` at ${options.visitTime}` : ""}${options.reason ? `. Note: ${options.reason}` : ""}`;
    updateData.notes = deal.notes ? `${deal.notes}\n${summary}` : summary;
  }

  await prisma.deal.update({
    where: { id: dealId },
    data: updateData,
  });

  const host = (await headers()).get("host") ?? "";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${deal.id}`;
  const listingUrl = `${protocol}://${host}/listings/${deal.listing.slug}`;

  if (deal.listing.agent?.email) {
    await sendShowingStatusEmail(deal.listing.agent.email, {
      agentName: deal.listing.agent.name,
      listingTitle: deal.listing.title,
      contactName: deal.contactName,
      showingStatus: status,
      updatedBy: options?.updatedBy ?? (user.role === "CUSTOMER" ? "the client" : "the seller"),
      visitDate: options?.visitDate,
      visitTime: options?.visitTime,
      reason: options?.reason,
      dealUrl,
      listingUrl,
    });
  }

  revalidateDealPaths(deal.listing.slug);
  revalidatePath(`/agent/dashboard/deals/${dealId}`);
  return { success: true };
}

export async function deleteDeal(dealId: number) {
  const user = await requireUser();

  const existing = await prisma.deal.findUnique({ where: { id: dealId }, include: { listing: true } });
  if (!existing) return;
  if (user.role !== "ADMIN" && existing.agentId !== user.id) {
    throw new Error("You are not allowed to delete this deal.");
  }

  await prisma.deal.delete({ where: { id: dealId } });

  revalidateDealPaths(existing.listing.slug, dealId);
  redirect(user.role === "ADMIN" ? "/admin/dashboard/deals" : "/agent/dashboard/deals");
}

/**
 * Strict server-side authorization check for deal conversation actions.
 * Never trusts the client for role or ownership.
 */
export async function requireDealParticipant(dealId: number) {
  const user = await requireUser();
  return resolveDealParticipant(user, dealId);
}

/**
 * Send a message in a deal conversation thread.
 */
export async function sendDealMessage(dealId: number, text: string) {
  const participant = await requireDealParticipant(dealId);
  return postDealMessage(participant, text, (await headers()).get("host"));
}

/**
 * Send an offer or counter-offer.
 * Enforces:
 * - Only one pending offer at a time (previous pending offers become COUNTERED).
 * - Automatic stage transitions:
 *   - Customer sends offer -> OFFER_MADE
 *   - Agent counters -> NEGOTIATION
 */
export async function sendDealOffer(
  dealId: number,
  amount: number,
  expiryOption: ExpiryOption = "none",
  text?: string,
  isCounter?: boolean
) {
  const participant = await requireDealParticipant(dealId);
  return makeDealOffer(participant, amount, expiryOption, text, isCounter, (await headers()).get("host"));
}

/**
 * Counter a specific pending offer message.
 */
export async function counterDealOffer(
  dealId: number,
  messageId: number,
  amount: number,
  expiryOption: ExpiryOption = "none",
  text?: string
) {
  const { user, deal, participantRole } = await requireDealParticipant(dealId);

  const existingOffer = await prisma.dealMessage.findUnique({
    where: { id: messageId },
  });

  if (!existingOffer || existingOffer.dealId !== dealId || existingOffer.type !== "OFFER") {
    return { success: false, message: "Offer not found." };
  }

  // Only the OTHER party can counter, never the sender
  if (existingOffer.senderRole === participantRole) {
    return { success: false, message: "You cannot counter your own offer." };
  }

  // Check if expired
  if (existingOffer.expiresAt && existingOffer.expiresAt < new Date()) {
    const formattedAmount = formatListingPrice(existingOffer.amount, deal.listing.currency);
    await prisma.$transaction([
      prisma.dealMessage.update({
        where: { id: messageId },
        data: { offerStatus: "EXPIRED" },
      }),
      prisma.dealMessage.create({
        data: {
          dealId,
          senderRole: "SYSTEM",
          type: "EVENT",
          text: `Offer of ${formattedAmount} expired`,
        },
      }),
    ]);

    try {
      const host = (await headers()).get("host") ?? "localhost:3000";
      const protocol = host.startsWith("localhost") ? "http" : "https";

      if (existingOffer.senderRole === "CUSTOMER") {
        const recipientEmail = deal.customer?.email || deal.contactEmail;
        const recipientName = deal.customer?.name || deal.contactName;
        if (recipientEmail) {
          await sendDealOfferExpiredEmail(recipientEmail, {
            recipient_name: recipientName,
            sender_name: recipientName,
            listing_title: deal.listing.title,
            amount: formattedAmount,
            deal_link: `${protocol}://${host}/customer/dashboard/deals/${deal.id}`,
          });
        }
      } else {
        if (deal.agent?.email) {
          await sendDealOfferExpiredEmail(deal.agent.email, {
            recipient_name: deal.agent.name,
            sender_name: deal.agent.name,
            listing_title: deal.listing.title,
            amount: formattedAmount,
            deal_link: `${protocol}://${host}/agent/dashboard/deals/${deal.id}`,
          });
        }
      }
    } catch (err) {
      console.error("Failed to send offer expired email:", err);
    }

    return { success: false, message: "This offer has expired and can no longer be countered." };
  }

  return sendDealOffer(dealId, amount, expiryOption, text, true);
}

/**
 * Accept a pending offer.
 * Re-validates server-side that offer is still PENDING and NOT expired.
 * Updates deal stage to UNDER_CONTRACT.
 */
export async function acceptDealOffer(dealId: number, messageId: number) {
  const participant = await requireDealParticipant(dealId);
  return acceptOffer(participant, messageId, (await headers()).get("host"));
}

/**
 * Reject a pending offer.
 */
export async function rejectDealOffer(dealId: number, messageId: number, reason?: string) {
  const participant = await requireDealParticipant(dealId);
  return rejectOffer(participant, messageId, reason, (await headers()).get("host"));
}

/**
 * Add a private note (AGENT ONLY).
 * Never shown or returned to customer.
 */
export async function addDealPrivateNote(dealId: number, text: string) {
  const { user, deal, participantRole } = await requireDealParticipant(dealId);

  if (participantRole !== "AGENT" && participantRole !== "ADMIN") {
    return { success: false, message: "Private notes are only available to the listing agent." };
  }

  const parsed = PrivateNoteSchema.safeParse({ dealId, text });
  if (!parsed.success) {
    return { success: false, message: parsed.error.issues[0]?.message || "Invalid note." };
  }

  await prisma.dealMessage.create({
    data: {
      dealId,
      senderRole: "AGENT",
      senderId: user.id,
      type: "NOTE",
      text: parsed.data.text,
      agentReadAt: new Date(),
    },
  });

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

/**
 * Manual stage change override (AGENT or ADMIN).
 * Available via the "More" (...) menu.
 */
export async function changeDealStage(dealId: number, stage: DealStage) {
  const { deal, participantRole } = await requireDealParticipant(dealId);

  if (participantRole !== "AGENT" && participantRole !== "ADMIN") {
    return { success: false, message: "Only agents can change the deal stage." };
  }

  const stageLabel = DEAL_STAGE_LABELS[stage] || stage;

  await prisma.$transaction([
    prisma.deal.update({
      where: { id: dealId },
      data: {
        stage,
        updatedAt: new Date(),
        ...(stage === "CLOSED_WON" || stage === "CLOSED_LOST" ? { closedAt: new Date() } : {}),
      },
    }),
    prisma.dealMessage.create({
      data: {
        dealId,
        senderRole: "SYSTEM",
        type: "EVENT",
        text: `Stage changed to ${stageLabel}`,
      },
    }),
  ]);

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

/**
 * Mark all unread messages as read for current viewer.
 */
export async function markDealThreadRead(dealId: number) {
  const { participantRole } = await requireDealParticipant(dealId);
  const now = new Date();

  if (participantRole === "AGENT" || participantRole === "ADMIN") {
    await prisma.dealMessage.updateMany({
      where: { dealId, agentReadAt: null },
      data: { agentReadAt: now },
    });
  } else if (participantRole === "CUSTOMER") {
    await prisma.dealMessage.updateMany({
      where: { dealId, type: { not: "NOTE" }, customerReadAt: null },
      data: { customerReadAt: now },
    });
  }

  return { success: true };
}

/**
 * Retrieve an existing deal or create a new one when a customer clicks "Make a Deal" on a listing.
 */
export async function getOrCreateCustomerDeal(listingId: number) {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, requireLogin: true };
  }

  const userId = Number(session.user.id);
  const userRole = session.user.role;

  if (userRole === "CUSTOMER") {
    let deal = await prisma.deal.findFirst({
      where: {
        listingId,
        OR: [
          { customerId: userId },
          ...(session.user.email ? [{ contactEmail: session.user.email }] : []),
        ],
      },
      select: { id: true, listing: { select: { slug: true } } },
    });

    if (!deal) {
      const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: {
          id: true,
          slug: true,
          agentId: true,
          title: true,
          agent: { select: { email: true, name: true, agentProfile: { select: { phone: true, whatsappOptIn: true } } } },
        },
      });

      if (!listing) {
        return { success: false, message: "Listing not found." };
      }

      deal = await prisma.deal.create({
        data: {
          listingId: listing.id,
          agentId: listing.agentId,
          customerId: userId,
          contactName: session.user.name || "Customer",
          contactEmail: session.user.email || "",
          contactPhone: null,
          message: "Customer initiated Make a Deal.",
        },
        select: { id: true, listing: { select: { slug: true } } },
      });

      await prisma.dealMessage.create({
        data: {
          dealId: deal.id,
          senderRole: "CUSTOMER",
          senderId: userId,
          type: "MESSAGE",
          text: "Hi, I am interested in this property and would like to make a deal.",
          agentReadAt: null,
          customerReadAt: new Date(),
        },
      });

      try {
        const host = (await headers()).get("host") ?? "localhost:3000";
        const protocol = host.startsWith("localhost") ? "http" : "https";
        const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${deal.id}`;

        await sendNewLeadNotification(listing.agent.email, {
          listingTitle: listing.title,
          contactName: session.user.name || "Customer",
          contactEmail: session.user.email || "",
          contactPhone: null,
          message: "Customer initiated Make a Deal.",
          dealUrl,
        });
        await notifyAgentNewLead(listing.agent.agentProfile, {
          listingTitle: listing.title,
          contactName: session.user.name || "Customer",
          dealUrl,
        });
      } catch (err) {
        console.error("Failed to send deal notification email:", err);
      }
    }

    revalidateDealPaths(deal.listing.slug, deal.id);
    return { success: true, dealUrl: `/customer/dashboard/deals/${deal.id}` };
  } else if (userRole === "AGENT") {
    const deal = await prisma.deal.findFirst({
      where: { listingId, agentId: userId },
      select: { id: true },
    });
    if (deal) {
      return { success: true, dealUrl: `/agent/dashboard/deals/${deal.id}` };
    }
    return { success: true, dealUrl: `/agent/dashboard/deals` };
  }

  return { success: false, message: "Only customer accounts can initiate deals on listings." };
}

/**
 * Customer action to book a site visit directly from the Deal detail page.
 * Transitions stage from NEW -> CONTACTED -> VIEWING_SCHEDULED (or directly to VIEWING_SCHEDULED),
 * records the customer's request message, writes audit events, and notifies the agent via email.
 */
export async function bookCustomerSiteVisit(dealId: number) {
  const { user, deal, participantRole } = await requireDealParticipant(dealId);
  if (participantRole !== "CUSTOMER") {
    return { success: false, message: "Only customers can book a site visit." };
  }

  const wasNew = deal.stage === "NEW";

  const customerMsg = {
    dealId,
    senderRole: "CUSTOMER" as const,
    senderId: user.id,
    type: "MESSAGE" as const,
    text: "Hi, I am interested in this property and would like to schedule a site visit.",
    agentReadAt: null,
    customerReadAt: new Date(),
  };

  const systemEvents: { dealId: number; senderRole: "SYSTEM"; type: "EVENT"; text: string }[] = [];

  if (wasNew) {
    systemEvents.push({
      dealId,
      senderRole: "SYSTEM",
      type: "EVENT",
      text: "Stage changed to Contacted",
    });
  }

  systemEvents.push({
    dealId,
    senderRole: "SYSTEM",
    type: "EVENT",
    text: "Stage changed to Viewing scheduled",
  });

  await prisma.$transaction([
    prisma.dealMessage.create({ data: customerMsg }),
    ...systemEvents.map((evt) => prisma.dealMessage.create({ data: evt })),
    prisma.deal.update({
      where: { id: dealId },
      data: {
        stage: "VIEWING_SCHEDULED",
        updatedAt: new Date(),
      },
    }),
  ]);

  try {
    const host = (await headers()).get("host") ?? "localhost:3000";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${dealId}`;
    const listingUrl = `${protocol}://${host}/listings/${deal.listing.slug}`;

    const agentEmail = deal.agent?.email;
    const agentName = deal.agent?.name || "Agent";

    if (agentEmail) {
      await sendSiteVisitRequestEmail(agentEmail, {
        agentName,
        listingTitle: deal.listing.title,
        contactName: deal.contactName,
        contactEmail: deal.contactEmail,
        contactPhone: deal.contactPhone,
        message: "Customer requested a site visit via Deal conversation.",
        dealUrl,
        listingUrl,
      });
    }
  } catch (err) {
    console.error("Failed to send site visit notification email:", err);
  }

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

/**
 * Customer action to mark a property deal as Not Interested.
 * Sets the stage to CLOSED_LOST, logs the decision, and alerts the agent.
 */
export async function customerNotInterested(dealId: number) {
  const { user, deal, participantRole } = await requireDealParticipant(dealId);
  if (participantRole !== "CUSTOMER") {
    return { success: false, message: "Only customers can perform this action." };
  }

  await prisma.$transaction([
    prisma.dealMessage.create({
      data: {
        dealId,
        senderRole: "CUSTOMER",
        senderId: user.id,
        type: "MESSAGE",
        text: "I am no longer interested in this property.",
        agentReadAt: null,
        customerReadAt: new Date(),
      },
    }),
    prisma.dealMessage.create({
      data: {
        dealId,
        senderRole: "SYSTEM",
        type: "EVENT",
        text: "Stage changed to Closed lost",
      },
    }),
    prisma.deal.update({
      where: { id: dealId },
      data: {
        stage: "CLOSED_LOST",
        closedAt: new Date(),
        updatedAt: new Date(),
      },
    }),
  ]);

  try {
    const host = (await headers()).get("host") ?? "localhost:3000";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${dealId}`;

    const agentEmail = deal.agent?.email;
    if (agentEmail) {
      await sendLeadOptedOutEmail(agentEmail, {
        agentName: deal.agent.name,
        contactName: deal.contactName,
        contactEmail: deal.contactEmail,
        listingTitle: deal.listing.title,
        dealUrl,
        reason: "Customer marked as Not Interested.",
      });
    }
  } catch (err) {
    console.error("Failed to send opted-out email:", err);
  }

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}



