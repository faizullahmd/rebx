/**
 * Pins the behaviour of the web deal and developer-approval actions. The mobile API shares
 * the same rules, so these guard both against drifting.
 *
 * Email is fully mocked: nothing is ever sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers({ host: "localhost:3000" })) }));
vi.mock("@/lib/inquiry-session", () => ({
  forgetInquirer: vi.fn(),
  readInquirySession: vi.fn(async () => ({ listings: [] })),
  rememberInquiry: vi.fn(),
}));
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map((k) => [k, vi.fn(async () => undefined)]));
});
vi.mock("@/lib/whatsapp", () => ({ notifyAgentNewLead: vi.fn(async () => undefined) }));

type Actor = { id: number; name: string; email: string; role: "ADMIN" | "AGENT" | "CUSTOMER" | "DEVELOPER" };
const h = vi.hoisted(() => ({ actor: null as unknown }));
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => (h.actor ? { user: h.actor } : null)),
}));
vi.mock("@/lib/session", () => ({
  requireUser: vi.fn(async () => h.actor),
  requireRole: vi.fn(async (role: string) => {
    if ((h.actor as Actor).role !== role) throw new Error("Unauthorized");
    return h.actor;
  }),
}));

import { prisma } from "@/lib/prisma";
import * as email from "@/lib/email";
import {
  acceptDealOffer,
  createInquiry,
  rejectDealOffer,
  sendDealMessage,
  sendDealOffer,
  updateDeal,
} from "@/lib/actions/deals";
import { approveDeveloperRequest, rejectDeveloperRequest } from "@/lib/actions/developer-requests";
import { bookSiteVisit, cancelSiteVisit, confirmSiteVisit } from "@/lib/actions/site-visits";

const mk = (id: number, role: Actor["role"]): Actor => ({ id, name: `${role} ${id}`, email: `wdr${id}@rebx.test`, role });
const ADMIN = mk(944001, "ADMIN");
const AGENT = mk(944002, "AGENT");
const CUSTOMER = mk(944003, "CUSTOMER");
const DEVELOPER = mk(944004, "DEVELOPER");
const STRANGER = mk(944005, "CUSTOMER");
const PEOPLE = [ADMIN, AGENT, CUSTOMER, DEVELOPER, STRANGER];
const LISTING = 944001;
const DEV_LISTING = 944002;
const DEV_EMAIL = "wdr-new-developer@rebx.test";

const as = (actor: Actor) => {
  h.actor = actor;
};

async function cleanDeals() {
  const listingIds = [LISTING, DEV_LISTING];
  await prisma.siteVisit.deleteMany({ where: { listingId: { in: listingIds } } });
  await prisma.booking.deleteMany({ where: { deal: { listingId: { in: listingIds } } } });
  await prisma.dealMessage.deleteMany({ where: { deal: { listingId: { in: listingIds } } } });
  await prisma.deal.deleteMany({ where: { listingId: { in: listingIds } } });
  await prisma.developerRequest.deleteMany({ where: { listingId: { in: listingIds } } });
}

async function cleanAll() {
  await cleanDeals();
  await prisma.listing.deleteMany({ where: { id: { in: [LISTING, DEV_LISTING] } } });
  await prisma.user.deleteMany({
    where: { OR: [{ id: { in: PEOPLE.map((p) => p.id) } }, { email: DEV_EMAIL }] },
  });
}

async function seedDeal(extra: Record<string, unknown> = {}, listingId = LISTING) {
  return prisma.deal.create({
    data: {
      listingId,
      agentId: AGENT.id,
      customerId: CUSTOMER.id,
      contactName: CUSTOMER.name,
      contactEmail: CUSTOMER.email,
      message: "hello",
      ...extra,
    },
  });
}

const dealRow = (id: number) => prisma.deal.findUniqueOrThrow({ where: { id } });
const thread = (dealId: number) => prisma.dealMessage.findMany({ where: { dealId }, orderBy: { id: "asc" } });
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};

beforeAll(async () => {
  await cleanAll();
  for (const p of PEOPLE) {
    await prisma.user.create({ data: { id: p.id, name: p.name, email: p.email, role: p.role, passwordHash: "x" } });
  }
  for (const [id, developerId] of [[LISTING, null], [DEV_LISTING, DEVELOPER.id]] as const) {
    await prisma.listing.create({
      data: {
        id,
        slug: `wdr-${id}`,
        title: `Rules Listing ${id}`,
        description: "Listing used by the deal rule tests",
        addressLine: "1 Test Road",
        city: "Testville",
        country: "India",
        agentId: AGENT.id,
        developerId,
        status: "ACTIVE",
        price: 5_000_000,
      },
    });
  }
});

beforeEach(async () => {
  await cleanDeals();
  await prisma.listing.updateMany({ where: { id: { in: [LISTING, DEV_LISTING] } }, data: { status: "ACTIVE" } });
  await prisma.listing.update({ where: { id: LISTING }, data: { developerId: null } });
  await prisma.user.deleteMany({ where: { email: DEV_EMAIL } });
  vi.clearAllMocks();
});

afterAll(cleanAll);

describe("web messages", () => {
  it("moves a new deal to Contacted on the agent's first reply and emails the customer", async () => {
    const deal = await seedDeal();
    as(AGENT);
    expect(await sendDealMessage(deal.id, "Hi there")).toEqual({ success: true });

    expect((await dealRow(deal.id)).stage).toBe("CONTACTED");
    const messages = await thread(deal.id);
    expect(messages.map((m) => [m.senderRole, m.type])).toEqual([["AGENT", "MESSAGE"], ["SYSTEM", "EVENT"]]);
    expect(email.sendDealNewMessageEmail).toHaveBeenCalledWith(CUSTOMER.email, expect.objectContaining({ sender_name: AGENT.name }));
  });

  it("refuses someone who is not part of the deal", async () => {
    const deal = await seedDeal();
    as(STRANGER);
    await expect(sendDealMessage(deal.id, "let me in")).rejects.toThrow(/not authorized/);
    expect(await thread(deal.id)).toHaveLength(0);
  });
});

describe("web offers", () => {
  const offerOf = async (dealId: number) =>
    (await thread(dealId)).filter((m) => m.type === "OFFER");

  it("keeps only one pending offer and sets the stage from who offered", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await sendDealOffer(deal.id, 100);
    expect((await dealRow(deal.id)).stage).toBe("OFFER_MADE");
    expect(email.sendDealNewOfferEmail).toHaveBeenCalledWith(AGENT.email, expect.anything());

    as(AGENT);
    await sendDealOffer(deal.id, 200);
    expect((await dealRow(deal.id)).stage).toBe("NEGOTIATION");
    expect((await offerOf(deal.id)).map((o) => o.offerStatus)).toEqual(["COUNTERED", "PENDING"]);
    expect(email.sendDealCounterOfferEmail).toHaveBeenCalledWith(CUSTOMER.email, expect.anything());
  });

  it("does not let the sender accept or reject their own offer", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await sendDealOffer(deal.id, 100);
    const [offer] = await offerOf(deal.id);

    expect(await acceptDealOffer(deal.id, offer.id)).toEqual({ success: false, message: "You cannot accept your own offer." });
    expect(await rejectDealOffer(deal.id, offer.id)).toEqual({ success: false, message: "You cannot reject your own offer." });
    expect((await offerOf(deal.id))[0].offerStatus).toBe("PENDING");
    expect((await dealRow(deal.id)).stage).toBe("OFFER_MADE");
  });

  it("accepts the other side's offer once", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await sendDealOffer(deal.id, 100);
    const [offer] = await offerOf(deal.id);

    as(AGENT);
    expect(await acceptDealOffer(deal.id, offer.id)).toEqual({ success: true });
    const row = await dealRow(deal.id);
    expect(row.stage).toBe("UNDER_CONTRACT");
    expect(Number(row.offerAmount)).toBe(100);
    expect(email.sendDealOfferAcceptedEmail).toHaveBeenCalledWith(CUSTOMER.email, expect.anything());

    expect((await acceptDealOffer(deal.id, offer.id)).success).toBe(false);
  });

  it("rejects without changing the stage", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await sendDealOffer(deal.id, 100);
    const [offer] = await offerOf(deal.id);

    as(AGENT);
    expect(await rejectDealOffer(deal.id, offer.id, "too low")).toEqual({ success: true });
    expect((await offerOf(deal.id))[0].offerStatus).toBe("REJECTED");
    expect((await dealRow(deal.id)).stage).toBe("OFFER_MADE");
    expect(email.sendDealOfferRejectedEmail).toHaveBeenCalledWith(CUSTOMER.email, expect.objectContaining({ message_preview: "too low" }));
  });

  it("expires instead of accepting a lapsed offer", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await sendDealOffer(deal.id, 100, "24h");
    const [offer] = await offerOf(deal.id);
    await prisma.dealMessage.update({ where: { id: offer.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    as(AGENT);
    expect(await acceptDealOffer(deal.id, offer.id)).toEqual({ success: false, message: "This offer has expired." });
    expect((await offerOf(deal.id))[0].offerStatus).toBe("EXPIRED");
    expect((await dealRow(deal.id)).stage).toBe("OFFER_MADE");
  });
});

describe("web stage changes", () => {
  it("marks the listing sold and books the sale on Closed Won", async () => {
    const deal = await seedDeal();
    as(AGENT);
    expect(await updateDeal(deal.id, undefined, form({ stage: "CLOSED_WON", offerAmount: "4500000" }))).toEqual({ message: "Deal updated." });

    expect((await dealRow(deal.id)).closedAt).not.toBeNull();
    expect((await prisma.listing.findUniqueOrThrow({ where: { id: LISTING } })).status).toBe("SOLD");
    const booking = await prisma.booking.findUniqueOrThrow({ where: { dealId: deal.id } });
    expect(Number(booking.saleAmount)).toBe(4500000);
    expect(booking.status).toBe("CONFIRMED");
  });

  it("asks the developer to confirm a sale on their listing", async () => {
    const deal = await seedDeal({}, DEV_LISTING);
    as(AGENT);
    await updateDeal(deal.id, undefined, form({ stage: "CLOSED_WON" }));

    expect((await prisma.booking.findUniqueOrThrow({ where: { dealId: deal.id } })).status).toBe("PENDING_CONFIRMATION");
    expect(email.sendBookingConfirmationNeededEmail).toHaveBeenCalledWith(DEVELOPER.email, expect.anything());
  });

  it("only lets the assigned agent or an admin change the deal", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    expect((await updateDeal(deal.id, undefined, form({ stage: "CLOSED_WON" })))?.message).toMatch(/not allowed/);
    expect((await dealRow(deal.id)).stage).toBe("NEW");
  });
});

describe("web inquiry", () => {
  it("creates the lead, the first message and notifies both sides", async () => {
    as(CUSTOMER);
    await createInquiry(LISTING, undefined, form({ message: "Is this available?" }));

    const deal = await prisma.deal.findFirstOrThrow({ where: { listingId: LISTING, customerId: CUSTOMER.id } });
    expect((await thread(deal.id)).map((m) => [m.senderRole, m.text])).toEqual([["CUSTOMER", "Is this available?"]]);
    expect(email.sendNewLeadNotification).toHaveBeenCalledWith(AGENT.email, expect.objectContaining({ contactEmail: CUSTOMER.email }));
    expect(email.sendInquiryConfirmation).toHaveBeenCalledWith(CUSTOMER.email, expect.anything());
  });
});

describe("web developer approval", () => {
  const seedRequest = () =>
    prisma.developerRequest.create({
      data: {
        listingId: LISTING,
        requestedById: AGENT.id,
        companyName: "New Co",
        contactName: "New Developer",
        contactEmail: DEV_EMAIL,
        contactPhone: "9999999999",
      },
    });

  it("creates the developer account, links the listing and sends the invite", async () => {
    const request = await seedRequest();
    as(ADMIN);
    await approveDeveloperRequest(request.id);

    const account = await prisma.user.findUniqueOrThrow({ where: { email: DEV_EMAIL } });
    expect(account.role).toBe("DEVELOPER");
    expect((await prisma.listing.findUniqueOrThrow({ where: { id: LISTING } })).developerId).toBe(account.id);
    const row = await prisma.developerRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect([row.status, row.createdDeveloperId]).toEqual(["APPROVED", account.id]);
    expect(email.sendDeveloperWelcomeEmail).toHaveBeenCalledWith(DEV_EMAIL, "New Co", expect.stringContaining("/reset-password/"));
  });

  it("rejects with a reason", async () => {
    const request = await seedRequest();
    as(ADMIN);
    await rejectDeveloperRequest(request.id, form({ rejectionReason: "Duplicate" }));
    const row = await prisma.developerRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect([row.status, row.rejectionReason]).toEqual(["REJECTED", "Duplicate"]);
  });
});

describe("web site visits", () => {
  const SLOT = "10:00 AM - 11:00 AM";
  const tomorrow = () => new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const book = (dealId: number) => bookSiteVisit(dealId, { date: tomorrow(), timeSlot: SLOT, visitType: "IN_PERSON" });
  const visitOf = (dealId: number) => prisma.siteVisit.findFirstOrThrow({ where: { dealId } });

  it("lets the customer book a pending visit and tells the agent", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    expect((await book(deal.id)).success).toBe(true);

    const visit = await visitOf(deal.id);
    expect([visit.status, visit.customerId, visit.agentId]).toEqual(["PENDING", CUSTOMER.id, AGENT.id]);
    expect((await dealRow(deal.id)).stage).toBe("VIEWING_SCHEDULED");
    expect(email.sendSiteVisitRequestEmail).toHaveBeenCalledWith(AGENT.email, expect.objectContaining({ visitTime: SLOT }));
  });

  it("does not let the agent book through the customer action", async () => {
    const deal = await seedDeal();
    as(AGENT);
    expect(await book(deal.id)).toEqual({ success: false, message: "Only customers can book a site visit." });
    expect(await prisma.siteVisit.count({ where: { dealId: deal.id } })).toBe(0);
  });

  it("only the agent confirms, only once, and never a cancelled visit", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await book(deal.id);
    const visit = await visitOf(deal.id);
    expect((await confirmSiteVisit(visit.id)).success).toBe(false);

    as(AGENT);
    expect((await confirmSiteVisit(visit.id)).success).toBe(true);
    expect(email.sendSiteVisitConfirmedAgentEmail).toHaveBeenCalled();
    expect((await confirmSiteVisit(visit.id)).message).toMatch(/already confirmed/);

    expect((await cancelSiteVisit(visit.id, { reason: "rain" })).success).toBe(true);
    expect(email.sendSiteVisitCancelledAgentEmail).toHaveBeenCalled();
    expect((await confirmSiteVisit(visit.id)).message).toMatch(/cancelled/);
    expect((await cancelSiteVisit(visit.id)).message).toMatch(/already cancelled/);
    expect((await visitOf(deal.id)).status).toBe("CANCELLED");
  });

  it("does not let the customer cancel through the agent action", async () => {
    const deal = await seedDeal();
    as(CUSTOMER);
    await book(deal.id);
    expect((await cancelSiteVisit((await visitOf(deal.id)).id)).success).toBe(false);
    expect((await visitOf(deal.id)).status).toBe("PENDING");
  });
});
