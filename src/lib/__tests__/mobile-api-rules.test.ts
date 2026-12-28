/**
 * The mobile API must enforce the same rules and side effects as the web app.
 * These call the real route handlers with real signed tokens. Email is fully mocked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map((k) => [k, vi.fn(async () => undefined)]));
});
vi.mock("@/lib/whatsapp", () => ({ notifyAgentNewLead: vi.fn(async () => undefined) }));

import { prisma } from "@/lib/prisma";
import * as email from "@/lib/email";
import { signMobileToken } from "@/lib/mobile-auth";
import { POST as inquire } from "@/app/api/mobile/deals/route";
import { PATCH as changeStage } from "@/app/api/mobile/deals/[id]/route";
import { POST as sendMessage } from "@/app/api/mobile/deals/[id]/messages/route";
import { PATCH as respondToOffer } from "@/app/api/mobile/deals/[id]/offers/route";
import { POST as bookVisit } from "@/app/api/mobile/site-visits/route";
import { PATCH as updateVisit } from "@/app/api/mobile/site-visits/[id]/route";
import { POST as decideRequest } from "@/app/api/mobile/admin/developer-requests/[id]/route";
import { POST as createListing } from "@/app/api/mobile/my-listings/route";
import { PATCH as editListing } from "@/app/api/mobile/my-listings/[id]/route";

type Role = "ADMIN" | "AGENT" | "CUSTOMER" | "DEVELOPER";
const mk = (id: number, role: Role, username: string | null = null) => ({
  id,
  role,
  username,
  name: `${role} ${id}`,
  email: `mob${id}@rebx.test`,
});
const ADMIN = mk(945001, "ADMIN");
const AGENT = mk(945002, "AGENT", "mob-agent-945002");
const CUSTOMER = mk(945003, "CUSTOMER");
const STRANGER = mk(945004, "CUSTOMER");
const NAMELESS_AGENT = mk(945005, "AGENT");
const PEOPLE = [ADMIN, AGENT, CUSTOMER, STRANGER, NAMELESS_AGENT];
const LISTING = 945001;
const DEV_EMAIL = "mob-new-developer@rebx.test";
const SLOT = "10:00 AM - 11:00 AM";

async function request(user: (typeof PEOPLE)[number] | null, body: unknown) {
  return new Request("http://localhost:3000/api/mobile", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      "content-type": "application/json",
      ...(user ? { authorization: `Bearer ${await signMobileToken(user)}` } : {}),
    },
    body: JSON.stringify(body),
  });
}
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const inDays = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function cleanDeals() {
  const where = { agentId: { in: [AGENT.id, NAMELESS_AGENT.id] } };
  await prisma.siteVisit.deleteMany({ where });
  await prisma.booking.deleteMany({ where: { deal: where } });
  await prisma.dealMessage.deleteMany({ where: { deal: where } });
  await prisma.deal.deleteMany({ where });
  await prisma.developerRequest.deleteMany({ where: { requestedById: AGENT.id } });
}
async function cleanAll() {
  await cleanDeals();
  await prisma.listing.deleteMany({ where: { agentId: { in: PEOPLE.map((p) => p.id) } } });
  await prisma.user.deleteMany({ where: { OR: [{ id: { in: PEOPLE.map((p) => p.id) } }, { email: DEV_EMAIL }] } });
}

const seedDeal = (extra: Record<string, unknown> = {}) =>
  prisma.deal.create({
    data: {
      listingId: LISTING,
      agentId: AGENT.id,
      customerId: CUSTOMER.id,
      contactName: CUSTOMER.name,
      contactEmail: CUSTOMER.email,
      ...extra,
    },
  });
const dealRow = (id: number) => prisma.deal.findUniqueOrThrow({ where: { id } });
const offerRow = (dealId: number) => prisma.dealMessage.findFirstOrThrow({ where: { dealId, type: "OFFER" } });
const offer = async (dealId: number, as = CUSTOMER, amount = 100) =>
  sendMessage(await request(as, { type: "OFFER", amount }), ctx(dealId));
const decide = async (dealId: number, messageId: number, as: (typeof PEOPLE)[number], decision = "ACCEPTED") =>
  respondToOffer(await request(as, { messageId, decision }), ctx(dealId));

beforeAll(async () => {
  await cleanAll();
  for (const p of PEOPLE) await prisma.user.create({ data: { ...p, passwordHash: "x" } });
  await prisma.listing.create({
    data: {
      id: LISTING,
      slug: "mob-945001",
      title: "Mobile Rules Listing",
      description: "Listing used by the mobile rule tests",
      addressLine: "1 Test Road",
      city: "Testville",
      country: "India",
      agentId: AGENT.id,
      status: "ACTIVE",
      price: 5_000_000,
      priceDisplay: "50 Lakh",
    },
  });
});
beforeEach(async () => {
  await cleanDeals();
  await prisma.listing.update({ where: { id: LISTING }, data: { status: "ACTIVE", developerId: null } });
  await prisma.user.deleteMany({ where: { email: DEV_EMAIL } });
  vi.clearAllMocks();
});
afterAll(cleanAll);

describe("mobile offers and messages", () => {
  it("does not let anyone accept or reject their own offer", async () => {
    const deal = await seedDeal();
    expect((await offer(deal.id)).status).toBe(201);
    const { id } = await offerRow(deal.id);

    for (const decision of ["ACCEPTED", "REJECTED"]) {
      const res = await decide(deal.id, id, CUSTOMER, decision);
      expect(res.status).toBe(409);
    }
    expect((await offerRow(deal.id)).offerStatus).toBe("PENDING");
    expect((await dealRow(deal.id)).stage).toBe("OFFER_MADE");
  });

  it("lets the other side accept, and emails about both steps", async () => {
    const deal = await seedDeal();
    await offer(deal.id);
    expect(email.sendDealNewOfferEmail).toHaveBeenCalledWith(AGENT.email, expect.anything());

    const res = await decide(deal.id, (await offerRow(deal.id)).id, AGENT);
    expect((await res.json()).data).toMatchObject({ offerStatus: "ACCEPTED", nextStage: "UNDER_CONTRACT" });
    expect(email.sendDealOfferAcceptedEmail).toHaveBeenCalledWith(CUSTOMER.email, expect.anything());
  });

  it("refuses an expired offer", async () => {
    const deal = await seedDeal();
    await offer(deal.id);
    const row = await offerRow(deal.id);
    await prisma.dealMessage.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    expect((await decide(deal.id, row.id, AGENT)).status).toBe(409);
    expect((await offerRow(deal.id)).offerStatus).toBe("EXPIRED");
  });

  it("keeps outsiders out and emails the other party about a message", async () => {
    const deal = await seedDeal();
    expect((await sendMessage(await request(STRANGER, { text: "hi" }), ctx(deal.id))).status).toBe(403);
    expect((await offer(deal.id, STRANGER)).status).toBe(403);
    expect((await sendMessage(await request(null, { text: "hi" }), ctx(deal.id))).status).toBe(401);

    const res = await sendMessage(await request(CUSTOMER, { text: "Still available?" }), ctx(deal.id));
    expect((await res.json()).data).toMatchObject({ text: "Still available?", senderRole: "CUSTOMER" });
    expect(email.sendDealNewMessageEmail).toHaveBeenCalledWith(AGENT.email, expect.anything());
  });

  it("notifies the agent about a new inquiry", async () => {
    const res = await inquire(await request(CUSTOMER, { listingId: LISTING, message: "Interested" }));
    expect(res.status).toBe(201);
    expect(email.sendNewLeadNotification).toHaveBeenCalledWith(AGENT.email, expect.objectContaining({ contactEmail: CUSTOMER.email }));
    expect(email.sendInquiryConfirmation).toHaveBeenCalledWith(CUSTOMER.email, expect.anything());

    const again = await inquire(await request(CUSTOMER, { listingId: LISTING, message: "Any update?" }));
    expect((await again.json()).data.existing).toBe(true);
    expect(email.sendDealNewMessageEmail).toHaveBeenCalledWith(AGENT.email, expect.anything());
  });
});

describe("mobile stage changes", () => {
  it("does everything the web does on Closed Won and keeps the offer amount and notes", async () => {
    const deal = await seedDeal({ offerAmount: 4_500_000, notes: "Keep me" });
    const res = await changeStage(await request(AGENT, { stage: "CLOSED_WON" }), ctx(deal.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data.stage).toBe("CLOSED_WON");

    const row = await dealRow(deal.id);
    expect([Number(row.offerAmount), row.notes]).toEqual([4_500_000, "Keep me"]);
    expect((await prisma.listing.findUniqueOrThrow({ where: { id: LISTING } })).status).toBe("SOLD");
    expect(Number((await prisma.booking.findUniqueOrThrow({ where: { dealId: deal.id } })).saleAmount)).toBe(4_500_000);
  });

  it("does not let the customer change the stage", async () => {
    const deal = await seedDeal();
    expect((await changeStage(await request(CUSTOMER, { stage: "CLOSED_WON" }), ctx(deal.id))).status).toBe(403);
    expect((await dealRow(deal.id)).stage).toBe("NEW");
  });
});

describe("mobile site visits", () => {
  const book = async (dealId: number, as = CUSTOMER, extra: Record<string, unknown> = {}) =>
    bookVisit(await request(as, { dealId, date: inDays(3), timeSlot: SLOT, ...extra }));
  const setStatus = async (id: number, status: string, as = AGENT) =>
    updateVisit(await request(as, { status }), ctx(id));
  const visitOf = (dealId: number) => prisma.siteVisit.findFirstOrThrow({ where: { dealId } });

  it("only accepts the web app's time slots and future dates", async () => {
    const deal = await seedDeal();
    expect((await book(deal.id, CUSTOMER, { timeSlot: "10:00 AM" })).status).toBe(400);
    expect((await book(deal.id, CUSTOMER, { date: "2001-01-01" })).status).toBe(400);
    expect((await book(deal.id, STRANGER)).status).toBe(403);
    expect(await prisma.siteVisit.count({ where: { dealId: deal.id } })).toBe(0);
  });

  it("emails the agent when the customer books, but not when the agent schedules", async () => {
    const first = await seedDeal();
    expect((await book(first.id)).status).toBe(201);
    expect(email.sendSiteVisitRequestEmail).toHaveBeenCalledTimes(1);

    const second = await seedDeal();
    expect((await book(second.id, AGENT, { date: inDays(4) })).status).toBe(201);
    expect(email.sendSiteVisitRequestEmail).toHaveBeenCalledTimes(1);
    expect((await visitOf(second.id)).customerId).toBe(CUSTOMER.id);
  });

  it("will not schedule for a lead without a customer account", async () => {
    const deal = await seedDeal({ customerId: null });
    expect((await book(deal.id, AGENT)).status).toBe(409);
  });

  it("never re-confirms a cancelled or completed visit", async () => {
    const deal = await seedDeal();
    await book(deal.id);
    const visit = await visitOf(deal.id);

    expect((await setStatus(visit.id, "CONFIRMED", CUSTOMER)).status).toBe(403);
    expect((await setStatus(visit.id, "CONFIRMED", STRANGER)).status).toBe(403);
    expect((await setStatus(visit.id, "CONFIRMED")).status).toBe(200);
    expect(email.sendSiteVisitConfirmedAgentEmail).toHaveBeenCalled();

    expect((await setStatus(visit.id, "CANCELLED", CUSTOMER)).status).toBe(200);
    expect(email.sendSiteVisitCancelledAgentEmail).toHaveBeenCalled();
    expect((await setStatus(visit.id, "CONFIRMED")).status).toBe(409);
    expect((await setStatus(visit.id, "CANCELLED")).status).toBe(409);

    await prisma.siteVisit.update({ where: { id: visit.id }, data: { status: "COMPLETED" } });
    expect((await setStatus(visit.id, "CONFIRMED")).status).toBe(409);
    expect((await setStatus(visit.id, "CANCELLED")).status).toBe(409);
  });
});

describe("mobile developer requests", () => {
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
  const act = async (id: number, decision: string, as = ADMIN) =>
    decideRequest(await request(as, { decision }), ctx(id));

  it("creates the developer account on approval and cannot then be rejected", async () => {
    const req = await seedRequest();
    expect((await act(req.id, "APPROVED", AGENT)).status).toBe(403);
    expect((await act(req.id, "APPROVED")).status).toBe(200);

    const account = await prisma.user.findUniqueOrThrow({ where: { email: DEV_EMAIL } });
    expect(account.role).toBe("DEVELOPER");
    expect((await prisma.listing.findUniqueOrThrow({ where: { id: LISTING } })).developerId).toBe(account.id);
    expect(email.sendDeveloperWelcomeEmail).toHaveBeenCalled();

    expect((await act(req.id, "REJECTED")).status).toBe(409);
  });

  it("leaves the request pending when the email already has an account", async () => {
    const req = await seedRequest();
    await prisma.developerRequest.update({ where: { id: req.id }, data: { contactEmail: CUSTOMER.email } });
    expect((await act(req.id, "APPROVED")).status).toBe(409);
    expect((await prisma.developerRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("PENDING");
  });
});

describe("mobile listings", () => {
  const body = { title: "Sea view flat", description: "A bright two bedroom flat", addressLine: "2 Road", city: "Testville" };

  it("requires a portfolio username, like the web", async () => {
    const res = await createListing(await request(NAMELESS_AGENT, body));
    expect(res.status).toBe(400);
    expect(await prisma.listing.count({ where: { agentId: NAMELESS_AGENT.id } })).toBe(0);
  });

  it("sends the listing submitted email", async () => {
    expect((await createListing(await request(AGENT, body))).status).toBe(201);
    expect(email.sendListingSubmittedEmail).toHaveBeenCalledWith(AGENT.email, expect.anything());
    await prisma.listing.deleteMany({ where: { agentId: AGENT.id, id: { not: LISTING } } });
  });

  it("drops the old price label only when the price actually changes", async () => {
    const label = async () => (await prisma.listing.findUniqueOrThrow({ where: { id: LISTING } })).priceDisplay;
    await editListing(await request(AGENT, { price: 5_000_000 }), ctx(LISTING));
    expect(await label()).toBe("50 Lakh");
    await editListing(await request(AGENT, { price: 6_000_000 }), ctx(LISTING));
    expect(await label()).toBeNull();
  });
});
