import "server-only";

/**
 * Deal rules shared by the web server actions and the mobile API.
 *
 * Deliberately NOT a "use server" module: these functions trust the actor they are given,
 * so they must never be callable from a browser. Each caller authenticates first.
 * `requestHost` is the request's Host header, used to build links in notification emails.
 */
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import {
  nextUserId,
} from "@/lib/user-id";
import {
  createPasswordResetToken,
  buildResetUrl,
} from "@/lib/password-reset-tokens";
import {
  sendNewLeadNotification,
  sendInquiryConfirmation,
  sendBookingConfirmationNeededEmail,
  sendLeadOptedOutEmail,
  sendSiteVisitRequestEmail,
  sendShowingCancelledEmail,
  sendDealNewMessageEmail,
  sendDealNewOfferEmail,
  sendDealCounterOfferEmail,
  sendDealOfferAcceptedEmail,
  sendDealOfferRejectedEmail,
  sendDealOfferExpiredEmail,
  sendWelcomeEmail,
  sendPasswordResetEmail,
} from "@/lib/email";
import {
  formatListingPrice,
} from "@/lib/price";
import {
  SendMessageSchema,
  SendOfferSchema,
  computeExpiryDate,
  checkRateLimit,
  type ExpiryOption,
} from "@/lib/validation/deal-message";
import {
  UpdateDealSchema,
  type UpdateDealState,
} from "@/lib/validation/deal";
import {
  notifyAgentNewLead,
} from "@/lib/whatsapp";
import type { DealStage, Role, Prisma } from "@prisma/client";

export interface DealActor {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export type DealParticipant = Awaited<ReturnType<typeof resolveDealParticipant>>;

export function revalidateDealPaths(listingSlug?: string, dealId?: number) {
  revalidatePath("/agent/dashboard/deals");
  revalidatePath("/agent/dashboard");
  revalidatePath("/customer/dashboard");
  revalidatePath("/customer/dashboard/deals");
  revalidatePath("/admin/dashboard/deals");
  revalidatePath("/admin/dashboard/listings");
  revalidatePath("/listings");
  if (listingSlug) revalidatePath(`/listings/${listingSlug}`);
  if (dealId) {
    revalidatePath(`/agent/dashboard/deals/${dealId}`);
    revalidatePath(`/customer/dashboard/deals/${dealId}`);
    revalidatePath(`/customer/dashboard/chat/${dealId}`);
  }
}

export type ListingForInquiry = NonNullable<Awaited<ReturnType<typeof findInquirableListing>>>;

export async function findInquirableListing(listingId: number) {
  const listing = await prisma.listing.findUnique({
    where: { id: listingId },
    include: {
      agent: {
        select: { name: true, email: true, agentProfile: { select: { phone: true, whatsappOptIn: true } } },
      },
    },
  });
  return listing && listing.status === "ACTIVE" ? listing : null;
}

/** Creates the lead and sends both emails. Shared by the full form and the one-click button. */
export async function recordInquiry(
  listing: ListingForInquiry,
  contact: { name: string; email: string; phone: string | null; message: string | null; customerId?: number },
  requestHost: string | null
): Promise<{ isNewAccountCreated: boolean; dealId: number }> {
  let customerId = contact.customerId;
  let isNewAccountCreated = false;

  const host = requestHost ?? "";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  const siteUrl = `${protocol}://${host}`;

  if (!customerId) {
    const existingUser = await prisma.user.findUnique({
      where: { email: contact.email },
      select: { id: true, role: true },
    });

    if (existingUser) {
      customerId = existingUser.id;
      console.log("\n========================================================");
      console.log("ℹ️ [ACCOUNT ALREADY EXISTS]");
      console.log(`👤 Customer Email: ${contact.email} [User ID: ${existingUser.id}]`);
      console.log("📌 Inquiry was linked to their existing account.");
      console.log("========================================================\n");
    } else {
      try {
        const rawPassword = crypto.randomBytes(24).toString("hex");
        const passwordHash = await bcrypt.hash(rawPassword, 10);

        const newUser = await prisma.$transaction(async (tx) => {
          const id = await nextUserId(tx, "CUSTOMER");
          return tx.user.create({
            data: {
              id,
              name: contact.name,
              email: contact.email,
              passwordHash,
              role: "CUSTOMER",
              customerProfile: {
                create: {
                  phone: contact.phone || null,
                },
              },
            },
            select: { id: true, name: true, email: true },
          });
        });

        customerId = newUser.id;
        isNewAccountCreated = true;

        const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
        const rawToken = await createPasswordResetToken(newUser.id, TOKEN_TTL_MS);
        const resetUrl = buildResetUrl(host, rawToken);

        console.log("\n========================================================");
        console.log("✨ [AUTO ACCOUNT CREATED]");
        console.log(`👤 Customer: ${newUser.name} (${newUser.email}) [ID: ${newUser.id}]`);
        console.log(`🔑 Reset/Set Password URL: ${resetUrl}`);
        console.log("========================================================\n");

        // Send welcome email
        try {
          await sendWelcomeEmail(newUser.email, newUser.name, siteUrl);
        } catch (err) {
          console.error("Failed to send welcome email to new customer:", err);
        }

        // Send password reset email
        try {
          await sendPasswordResetEmail(newUser.email, resetUrl);
        } catch (err) {
          console.error("Failed to send password reset email to new customer:", err);
        }
      } catch (err) {
        console.error("Failed to auto-create customer account on inquiry:", err);
      }
    }
  }

  const deal = await prisma.deal.create({
    data: {
      listingId: listing.id,
      agentId: listing.agentId,
      ...(customerId ? { customerId } : {}),
      contactName: contact.name,
      contactEmail: contact.email,
      contactPhone: contact.phone,
      message: contact.message,
    },
  });

  // Automatically insert the initial customer inquiry message as Message #1 in the conversation thread
  const initialText =
    contact.message?.trim() ||
    "Hi, I am interested in this property and would like to connect with the listing agent.";

  await prisma.dealMessage.create({
    data: {
      dealId: deal.id,
      senderRole: "CUSTOMER",
      senderId: customerId ?? null,
      type: "MESSAGE",
      text: initialText,
      agentReadAt: null,
      customerReadAt: new Date(),
    },
  });

  const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${deal.id}`;

  await sendNewLeadNotification(listing.agent.email, {
    listingTitle: listing.title,
    contactName: contact.name,
    contactEmail: contact.email,
    contactPhone: contact.phone,
    message: contact.message,
    dealUrl,
  });

  await sendInquiryConfirmation(contact.email, {
    listingTitle: listing.title,
    agentName: listing.agent.name,
  });

  // Optional WhatsApp alert (only if the agent opted in); never throws.
  await notifyAgentNewLead(listing.agent.agentProfile, {
    listingTitle: listing.title,
    contactName: contact.name,
    dealUrl,
  });

  // If the inquiry specifically requests a visit or viewing, also send the site visit alert
  if (
    contact.message &&
    (contact.message.toLowerCase().includes("visit") || contact.message.toLowerCase().includes("viewing")) &&
    listing.agent.email
  ) {
    await sendSiteVisitRequestEmail(listing.agent.email, {
      agentName: listing.agent.name,
      listingTitle: listing.title,
      contactName: contact.name,
      contactEmail: contact.email,
      contactPhone: contact.phone,
      message: contact.message,
      dealUrl,
      listingUrl: `${protocol}://${host}/listings/${listing.slug}`,
    });
  }

  revalidateDealPaths(listing.slug);

  return { isNewAccountCreated, dealId: deal.id };
}

/** Works out how `user` relates to a deal, or throws if they have no part in it. */
export async function resolveDealParticipant<U extends DealActor>(user: U, dealId: number) {
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    include: {
      listing: { select: { agentId: true, title: true, slug: true, currency: true } },
      agent: { select: { id: true, name: true, email: true } },
      customer: { select: { id: true, name: true, email: true } },
    },
  });

  if (!deal) {
    throw new Error("Deal not found.");
  }

  let participantRole: "AGENT" | "CUSTOMER" | "ADMIN";

  if (user.role === "ADMIN") {
    participantRole = "ADMIN";
  } else if (deal.agentId === user.id || deal.listing.agentId === user.id) {
    participantRole = "AGENT";
  } else if (
    deal.customerId === user.id ||
    (user.email && deal.contactEmail.toLowerCase() === user.email.toLowerCase())
  ) {
    participantRole = "CUSTOMER";
  } else {
    throw new Error("You are not authorized to access this deal.");
  }

  return { user, deal, participantRole };
}

export async function postDealMessage(
  { user, deal, participantRole }: DealParticipant,
  text: string,
  requestHost: string | null
) {
  const dealId = deal.id;

  if (!checkRateLimit(user.id)) {
    return { success: false, message: "Too many messages sent. Please slow down." };
  }

  const parsed = SendMessageSchema.safeParse({ dealId, text });
  if (!parsed.success) {
    return { success: false, message: parsed.error.issues[0]?.message || "Invalid message." };
  }

  const roleForMsg = participantRole === "CUSTOMER" ? "CUSTOMER" : "AGENT";

  // If this is the agent's first reply on a NEW deal, automatically transition to CONTACTED
  let nextStage = deal.stage;
  const isAgentFirstReply = roleForMsg === "AGENT" && deal.stage === "NEW";
  if (isAgentFirstReply) {
    nextStage = "CONTACTED";
  }

  await prisma.$transaction([
    prisma.dealMessage.create({
      data: {
        dealId,
        senderRole: roleForMsg,
        senderId: user.id,
        type: "MESSAGE",
        text: parsed.data.text,
        agentReadAt: roleForMsg === "AGENT" ? new Date() : null,
        customerReadAt: roleForMsg === "CUSTOMER" ? new Date() : null,
      },
    }),
    prisma.deal.update({
      where: { id: dealId },
      data: {
        stage: nextStage,
        updatedAt: new Date(),
      },
    }),
    ...(isAgentFirstReply
      ? [
          prisma.dealMessage.create({
            data: {
              dealId,
              senderRole: "SYSTEM",
              type: "EVENT",
              text: "Stage changed to Contacted",
            },
          }),
        ]
      : []),
  ]);

  // Asynchronous notification email in try/catch (never fails the action)
  try {
    const host = requestHost ?? "localhost:3000";
    const protocol = host.startsWith("localhost") ? "http" : "https";

    if (roleForMsg === "AGENT") {
      const recipientEmail = deal.customer?.email || deal.contactEmail;
      const recipientName = deal.customer?.name || deal.contactName;
      if (recipientEmail) {
        await sendDealNewMessageEmail(recipientEmail, {
          recipient_name: recipientName,
          sender_name: user.name,
          listing_title: deal.listing.title,
          message_preview: parsed.data.text.slice(0, 150),
          deal_link: `${protocol}://${host}/customer/dashboard/deals/${deal.id}`,
        });
      }
    } else {
      if (deal.agent?.email) {
        await sendDealNewMessageEmail(deal.agent.email, {
          recipient_name: deal.agent.name,
          sender_name: user.name || deal.contactName,
          listing_title: deal.listing.title,
          message_preview: parsed.data.text.slice(0, 150),
          deal_link: `${protocol}://${host}/agent/dashboard/deals/${deal.id}`,
        });
      }
    }
  } catch (err) {
    console.error("Failed to send message email:", err);
  }

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

export async function makeDealOffer(
  { user, deal, participantRole }: DealParticipant,
  amount: number,
  expiryOption: ExpiryOption,
  text: string | undefined,
  isCounter: boolean | undefined,
  requestHost: string | null
) {
  const dealId = deal.id;

  if (!checkRateLimit(user.id)) {
    return { success: false, message: "Too many requests. Please wait a moment." };
  }

  const parsed = SendOfferSchema.safeParse({ dealId, amount, expiry: expiryOption, text });
  if (!parsed.success) {
    return { success: false, message: parsed.error.issues[0]?.message || "Invalid offer." };
  }

  const roleForMsg = participantRole === "CUSTOMER" ? "CUSTOMER" : "AGENT";
  const expiresAt = computeExpiryDate(parsed.data.expiry);
  const formattedAmount = formatListingPrice(parsed.data.amount, deal.listing.currency);

  // Check if there was already an offer in this deal to distinguish new offer vs counter-offer
  const previousOfferCount = await prisma.dealMessage.count({
    where: { dealId, type: "OFFER" },
  });
  const isCounterOffer = isCounter ?? previousOfferCount > 0;

  const nextStage: DealStage = roleForMsg === "CUSTOMER" ? "OFFER_MADE" : "NEGOTIATION";
  const systemEventText = isCounterOffer
    ? `Counter offer proposed: ${formattedAmount}`
    : `Offer submitted: ${formattedAmount}`;

  await prisma.$transaction([
    // Mark any existing pending offers on this deal as COUNTERED
    prisma.dealMessage.updateMany({
      where: { dealId, type: "OFFER", offerStatus: "PENDING" },
      data: { offerStatus: "COUNTERED" },
    }),
    // Create the new offer message
    prisma.dealMessage.create({
      data: {
        dealId,
        senderRole: roleForMsg,
        senderId: user.id,
        type: "OFFER",
        text: parsed.data.text || (isCounterOffer ? `Countered with ${formattedAmount}` : `Offered ${formattedAmount}`),
        amount: parsed.data.amount,
        currency: deal.listing.currency || "INR",
        offerStatus: "PENDING",
        expiresAt,
        agentReadAt: roleForMsg === "AGENT" ? new Date() : null,
        customerReadAt: roleForMsg === "CUSTOMER" ? new Date() : null,
      },
    }),
    // Create system audit event
    prisma.dealMessage.create({
      data: {
        dealId,
        senderRole: "SYSTEM",
        type: "EVENT",
        text: systemEventText,
      },
    }),
    // Update deal stage and current offerAmount
    prisma.deal.update({
      where: { id: dealId },
      data: {
        stage: nextStage,
        offerAmount: parsed.data.amount,
        updatedAt: new Date(),
      },
    }),
  ]);

  // Send notification email in safe try/catch
  try {
    const host = requestHost ?? "localhost:3000";
    const protocol = host.startsWith("localhost") ? "http" : "https";

    const formattedExpiry = expiresAt
      ? expiresAt.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        })
      : null;

    if (roleForMsg === "AGENT") {
      const recipientEmail = deal.customer?.email || deal.contactEmail;
      const recipientName = deal.customer?.name || deal.contactName;
      if (recipientEmail) {
        const payload = {
          recipient_name: recipientName,
          sender_name: user.name || deal.agent?.name || "Listing Agent",
          listing_title: deal.listing.title,
          amount: formattedAmount,
          message_preview: parsed.data.text || null,
          deal_link: `${protocol}://${host}/customer/dashboard/deals/${deal.id}`,
          expires_at: formattedExpiry,
        };

        if (isCounterOffer) {
          await sendDealCounterOfferEmail(recipientEmail, payload);
        } else {
          await sendDealNewOfferEmail(recipientEmail, payload);
        }
      }
    } else {
      if (deal.agent?.email) {
        const payload = {
          recipient_name: deal.agent.name,
          sender_name: user.name || deal.customer?.name || deal.contactName || "Client",
          listing_title: deal.listing.title,
          amount: formattedAmount,
          message_preview: parsed.data.text || null,
          deal_link: `${protocol}://${host}/agent/dashboard/deals/${deal.id}`,
          expires_at: formattedExpiry,
        };

        if (isCounterOffer) {
          await sendDealCounterOfferEmail(deal.agent.email, payload);
        } else {
          await sendDealNewOfferEmail(deal.agent.email, payload);
        }
      }
    }
  } catch (err) {
    console.error("Failed to send offer/counter-offer email:", err);
  }

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

const ALREADY_ANSWERED = "This offer has already been responded to.";

/** Moves an offer out of PENDING. False means another response got there first. */
async function claimPendingOffer(
  tx: Prisma.TransactionClient,
  messageId: number,
  offerStatus: "ACCEPTED" | "REJECTED" | "EXPIRED"
) {
  const { count } = await tx.dealMessage.updateMany({
    where: { id: messageId, offerStatus: "PENDING" },
    data: { offerStatus },
  });
  return count === 1;
}

export async function acceptOffer(
  { user, deal, participantRole }: DealParticipant,
  messageId: number,
  requestHost: string | null
) {
  const dealId = deal.id;

  const offer = await prisma.dealMessage.findUnique({
    where: { id: messageId },
  });

  if (!offer || offer.dealId !== dealId || offer.type !== "OFFER") {
    return { success: false, message: "Offer not found." };
  }

  // Only the OTHER party can accept
  if (offer.senderId === user.id || offer.senderRole === participantRole) {
    return { success: false, message: "You cannot accept your own offer." };
  }

  if (offer.offerStatus !== "PENDING") {
    return { success: false, message: `Offer is already ${offer.offerStatus?.toLowerCase()}.` };
  }

  const formattedAmount = formatListingPrice(offer.amount, deal.listing.currency);

  if (offer.expiresAt && offer.expiresAt < new Date()) {
    const expiredNow = await prisma.$transaction(async (tx) => {
      if (!(await claimPendingOffer(tx, messageId, "EXPIRED"))) return false;
      await tx.dealMessage.create({
        data: {
          dealId,
          senderRole: "SYSTEM",
          type: "EVENT",
          text: `Offer of ${formattedAmount} expired`,
        },
      });
      return true;
    });
    if (!expiredNow) return { success: false, message: "This offer has expired." };

    try {
      const host = requestHost ?? "localhost:3000";
      const protocol = host.startsWith("localhost") ? "http" : "https";

      if (offer.senderRole === "CUSTOMER") {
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

    return { success: false, message: "This offer has expired." };
  }

  const accepted = await prisma.$transaction(async (tx) => {
    if (!(await claimPendingOffer(tx, messageId, "ACCEPTED"))) return false;
    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "SYSTEM",
        type: "EVENT",
        text: `Offer accepted: ${formattedAmount}. Stage changed to Under contract`,
      },
    });
    await tx.deal.update({
      where: { id: dealId },
      data: {
        stage: "UNDER_CONTRACT",
        offerAmount: offer.amount,
        updatedAt: new Date(),
      },
    });
    return true;
  });
  if (!accepted) return { success: false, message: ALREADY_ANSWERED };

  // Send notification email in safe try/catch
  try {
    const host = requestHost ?? "localhost:3000";
    const protocol = host.startsWith("localhost") ? "http" : "https";

    if (participantRole === "AGENT") {
      const recipientEmail = deal.customer?.email || deal.contactEmail;
      const recipientName = deal.customer?.name || deal.contactName;
      if (recipientEmail) {
        await sendDealOfferAcceptedEmail(recipientEmail, {
          recipient_name: recipientName,
          sender_name: user.name || deal.agent?.name || "Listing Agent",
          listing_title: deal.listing.title,
          amount: formattedAmount,
          deal_link: `${protocol}://${host}/customer/dashboard/deals/${deal.id}`,
        });
      }
    } else {
      if (deal.agent?.email) {
        await sendDealOfferAcceptedEmail(deal.agent.email, {
          recipient_name: deal.agent.name,
          sender_name: user.name || deal.customer?.name || deal.contactName || "Client",
          listing_title: deal.listing.title,
          amount: formattedAmount,
          deal_link: `${protocol}://${host}/agent/dashboard/deals/${deal.id}`,
        });
      }
    }
  } catch (err) {
    console.error("Failed to send offer accepted email:", err);
  }

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

export async function rejectOffer(
  { user, deal, participantRole }: DealParticipant,
  messageId: number,
  reason: string | undefined,
  requestHost: string | null
) {
  const dealId = deal.id;

  const offer = await prisma.dealMessage.findUnique({
    where: { id: messageId },
  });

  if (!offer || offer.dealId !== dealId || offer.type !== "OFFER") {
    return { success: false, message: "Offer not found." };
  }

  // Only the OTHER party can reject
  if (offer.senderId === user.id || offer.senderRole === participantRole) {
    return { success: false, message: "You cannot reject your own offer." };
  }

  if (offer.offerStatus !== "PENDING") {
    return { success: false, message: `Offer is already ${offer.offerStatus?.toLowerCase()}.` };
  }

  const formattedAmount = formatListingPrice(offer.amount, deal.listing.currency);
  const rejectNote = reason ? ` (${reason})` : "";

  const rejected = await prisma.$transaction(async (tx) => {
    if (!(await claimPendingOffer(tx, messageId, "REJECTED"))) return false;
    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "SYSTEM",
        type: "EVENT",
        text: `Offer of ${formattedAmount} rejected${rejectNote}`,
      },
    });
    await tx.deal.update({
      where: { id: dealId },
      data: { updatedAt: new Date() },
    });
    return true;
  });
  if (!rejected) return { success: false, message: ALREADY_ANSWERED };

  // Send notification email in safe try/catch
  try {
    const host = requestHost ?? "localhost:3000";
    const protocol = host.startsWith("localhost") ? "http" : "https";

    if (participantRole === "AGENT") {
      const recipientEmail = deal.customer?.email || deal.contactEmail;
      const recipientName = deal.customer?.name || deal.contactName;
      if (recipientEmail) {
        await sendDealOfferRejectedEmail(recipientEmail, {
          recipient_name: recipientName,
          sender_name: user.name || deal.agent?.name || "Listing Agent",
          listing_title: deal.listing.title,
          amount: formattedAmount,
          message_preview: reason || null,
          deal_link: `${protocol}://${host}/customer/dashboard/deals/${deal.id}`,
        });
      }
    } else {
      if (deal.agent?.email) {
        await sendDealOfferRejectedEmail(deal.agent.email, {
          recipient_name: deal.agent.name,
          sender_name: user.name || deal.customer?.name || deal.contactName || "Client",
          listing_title: deal.listing.title,
          amount: formattedAmount,
          message_preview: reason || null,
          deal_link: `${protocol}://${host}/agent/dashboard/deals/${deal.id}`,
        });
      }
    }
  } catch (err) {
    console.error("Failed to send offer rejected email:", err);
  }

  revalidateDealPaths(deal.listing.slug, dealId);
  return { success: true };
}

/** Stage / offer / notes update by the assigned agent or an admin, with all its side effects. */
export async function applyDealUpdate(
  user: DealActor,
  dealId: number,
  input: Record<string, unknown>,
  requestHost: string | null
): Promise<UpdateDealState> {
  const existing = await prisma.deal.findUnique({
    where: { id: dealId },
    include: {
      listing: {
        include: {
          agent: { select: { id: true, name: true, email: true } },
          developer: {
            select: {
              id: true,
              name: true,
              email: true,
              developerProfile: { select: { companyName: true } },
            },
          },
        },
      },
      booking: true,
    },
  });
  if (!existing) {
    return { message: "Deal not found." };
  }
  if (user.role !== "ADMIN" && existing.agentId !== user.id) {
    return { message: "You are not allowed to edit this deal." };
  }

  const validatedFields = UpdateDealSchema.safeParse(input);
  if (!validatedFields.success) {
    return { errors: validatedFields.error.flatten().fieldErrors };
  }

  const { stage, offerAmount, notes } = validatedFields.data;
  const closingNow =
    (stage === "CLOSED_WON" || stage === "CLOSED_LOST") && existing.stage !== stage;
  const winningNow = closingNow && stage === "CLOSED_WON";
  const needsNewBooking = winningNow && !existing.booking;
  const developer = existing.listing.developer;

  const listingUpdate =
    stage === "CLOSED_WON"
      ? { status: "SOLD" as const }
      : stage === "UNDER_CONTRACT" && existing.listing.status !== "SOLD"
        ? { status: "UNDER_OFFER" as const }
        : null;

  await prisma.$transaction([
    prisma.deal.update({
      where: { id: dealId },
      data: {
        stage,
        offerAmount: offerAmount ?? null,
        notes: notes || null,
        ...(closingNow ? { closedAt: new Date() } : {}),
      },
    }),
    ...(listingUpdate
      ? [prisma.listing.update({ where: { id: existing.listingId }, data: listingUpdate })]
      : []),
    ...(needsNewBooking
      ? [
          prisma.booking.create({
            data: {
              dealId,
              saleAmount: offerAmount ?? existing.listing.price ?? 0,
              status: developer ? "PENDING_CONFIRMATION" : "CONFIRMED",
              ...(developer ? {} : { confirmedAt: new Date() }),
            },
          }),
        ]
      : []),
  ]);

  if (needsNewBooking && developer) {
    const host = requestHost ?? "";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const bookingUrl = `${protocol}://${host}/agent/dashboard/deals/${dealId}`;

    await sendBookingConfirmationNeededEmail(developer.email, {
      listingTitle: existing.listing.title,
      agentName: user.name,
      saleAmount: Number(offerAmount ?? existing.listing.price),
      bookingUrl,
    });
  }

  // Trigger lead opt-out email if deal is closed lost due to opting out
  if (
    closingNow &&
    stage === "CLOSED_LOST" &&
    (notes?.toLowerCase().includes("opt") || notes?.toLowerCase().includes("unsub"))
  ) {
    const host = requestHost ?? "";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${dealId}`;

    await sendLeadOptedOutEmail(existing.listing.agent.email, {
      agentName: existing.listing.agent.name,
      contactName: existing.contactName,
      contactEmail: existing.contactEmail,
      listingTitle: existing.listing.title,
      dealUrl,
      reason: notes || "Lead opted out.",
    });
  }

  // Trigger site-visit request email if stage changed to VIEWING_SCHEDULED
  const viewingScheduledNow = stage === "VIEWING_SCHEDULED" && existing.stage !== "VIEWING_SCHEDULED";
  if (viewingScheduledNow && existing.listing.agent?.email) {
    const host = requestHost ?? "";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${dealId}`;
    const listingUrl = `${protocol}://${host}/listings/${existing.listing.slug}`;

    await sendSiteVisitRequestEmail(existing.listing.agent.email, {
      agentName: existing.listing.agent.name,
      listingTitle: existing.listing.title,
      contactName: existing.contactName,
      contactEmail: existing.contactEmail,
      contactPhone: existing.contactPhone,
      message: notes || existing.message,
      dealUrl,
      listingUrl,
    });
  }

  // Trigger showing cancelled email if a scheduled viewing is moved to CLOSED_LOST
  if (
    existing.stage === "VIEWING_SCHEDULED" &&
    stage === "CLOSED_LOST" &&
    existing.listing.agent?.email
  ) {
    const host = requestHost ?? "";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    const dealUrl = `${protocol}://${host}/agent/dashboard/deals/${dealId}`;
    const listingUrl = `${protocol}://${host}/listings/${existing.listing.slug}`;

    await sendShowingCancelledEmail(existing.listing.agent.email, {
      agentName: existing.listing.agent.name,
      listingTitle: existing.listing.title,
      contactName: existing.contactName,
      updatedBy: user.role === "CUSTOMER" ? "the client" : "the seller",
      reason: notes || "Showing cancelled.",
      dealUrl,
      listingUrl,
    });
  }

  revalidateDealPaths(existing.listing.slug);
  revalidatePath(`/agent/dashboard/deals/${dealId}`);
  revalidatePath("/developer/dashboard/bookings");
  revalidatePath("/admin/dashboard/bookings");

  return { message: "Deal updated." };
}
