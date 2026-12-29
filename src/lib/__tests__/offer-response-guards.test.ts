/**
 * Nobody answers their own offer, and only one of several simultaneous responses applies.
 * These rules are shared by the web actions and the mobile API.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map((k) => [k, vi.fn(async () => undefined)]));
});

import { prisma } from "@/lib/prisma";
import * as email from "@/lib/email";
import { acceptOffer, makeDealOffer, rejectOffer, resolveDealParticipant } from "@/lib/data/deal-operations";

type Role = "ADMIN" | "AGENT" | "CUSTOMER";
const mk = (id: number, role: Role) => ({ id, role, name: `${role} ${id}`, email: `guard${id}@rebx.test` });
const ADMIN = mk(947001, "ADMIN");
const AGENT = mk(947002, "AGENT");
const CUSTOMER = mk(947003, "CUSTOMER");
const PEOPLE = [ADMIN, AGENT, CUSTOMER];
const LISTING = 947001;

async function cleanDeals() {
  await prisma.dealMessage.deleteMany({ where: { deal: { agentId: AGENT.id } } });
  await prisma.deal.deleteMany({ where: { agentId: AGENT.id } });
}
async function cleanAll() {
  await cleanDeals();
  await prisma.listing.deleteMany({ where: { id: LISTING } });
  await prisma.user.deleteMany({ where: { id: { in: PEOPLE.map((p) => p.id) } } });
}

beforeAll(async () => {
  await cleanAll();
  for (const p of PEOPLE) await prisma.user.create({ data: { ...p, passwordHash: "x" } });
  await prisma.listing.create({
    data: { id: LISTING, title: "Guard test", slug: "guard-test-947001", country: "IN", agentId: AGENT.id, status: "ACTIVE", description: "d", addressLine: "a", city: "c" },
  });
});
beforeEach(async () => {
  await cleanDeals();
  vi.clearAllMocks();
});
afterAll(cleanAll);

async function dealWithOffer(from: (typeof PEOPLE)[number]) {
  const deal = await prisma.deal.create({
    data: { listingId: LISTING, agentId: AGENT.id, customerId: CUSTOMER.id, contactName: CUSTOMER.name, contactEmail: CUSTOMER.email },
  });
  await makeDealOffer(await resolveDealParticipant(from, deal.id), 100, "none", "", undefined, null);
  const offer = await prisma.dealMessage.findFirstOrThrow({ where: { dealId: deal.id, type: "OFFER" } });
  vi.clearAllMocks();
  return { dealId: deal.id, offerId: offer.id };
}
const state = async (dealId: number, offerId: number) => ({
  status: (await prisma.dealMessage.findUniqueOrThrow({ where: { id: offerId } })).offerStatus,
  stage: (await prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).stage,
  responses: (
    await prisma.dealMessage.findMany({ where: { dealId, type: "EVENT", text: { not: { startsWith: "Offer submitted" } } } })
  ).map((m) => m.text),
});

describe("answering your own offer", () => {
  it("is refused for an admin, whose offer is filed under the agent side", async () => {
    const { dealId, offerId } = await dealWithOffer(ADMIN);
    const admin = await resolveDealParticipant(ADMIN, dealId);

    expect(await acceptOffer(admin, offerId, null)).toMatchObject({ success: false, message: "You cannot accept your own offer." });
    expect(await rejectOffer(admin, offerId, undefined, null)).toMatchObject({ success: false, message: "You cannot reject your own offer." });
    expect(await state(dealId, offerId)).toMatchObject({ status: "PENDING", responses: [] });
  });

  it("still lets an admin answer a customer's offer", async () => {
    const { dealId, offerId } = await dealWithOffer(CUSTOMER);
    expect(await acceptOffer(await resolveDealParticipant(ADMIN, dealId), offerId, null)).toMatchObject({ success: true });
  });
});

describe("simultaneous responses", () => {
  it("applies either the accept or the reject, never both", async () => {
    for (let i = 0; i < 5; i++) {
      const { dealId, offerId } = await dealWithOffer(CUSTOMER);
      const agent = await resolveDealParticipant(AGENT, dealId);
      const [accept, reject] = await Promise.all([
        acceptOffer(agent, offerId, null),
        rejectOffer(agent, offerId, undefined, null),
      ]);

      expect([accept.success, reject.success].filter(Boolean)).toHaveLength(1);
      const after = await state(dealId, offerId);
      expect(after.responses).toHaveLength(1);
      expect(after).toMatchObject(
        accept.success ? { status: "ACCEPTED", stage: "UNDER_CONTRACT" } : { status: "REJECTED", stage: "OFFER_MADE" },
      );
    }
  });

  it("records a double accept once and sends one email", async () => {
    const { dealId, offerId } = await dealWithOffer(CUSTOMER);
    const agent = await resolveDealParticipant(AGENT, dealId);
    const results = await Promise.all([acceptOffer(agent, offerId, null), acceptOffer(agent, offerId, null)]);

    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect((await state(dealId, offerId)).responses).toHaveLength(1);
    expect(email.sendDealOfferAcceptedEmail).toHaveBeenCalledTimes(1);
  });

  it("expires a lapsed offer once and sends one email", async () => {
    const { dealId, offerId } = await dealWithOffer(CUSTOMER);
    await prisma.dealMessage.update({ where: { id: offerId }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const agent = await resolveDealParticipant(AGENT, dealId);
    const results = await Promise.all([acceptOffer(agent, offerId, null), acceptOffer(agent, offerId, null)]);

    expect(results.filter((r) => r.success)).toHaveLength(0);
    expect(await state(dealId, offerId)).toMatchObject({ status: "EXPIRED", responses: [expect.stringContaining("expired")] });
    expect(email.sendDealOfferExpiredEmail).toHaveBeenCalledTimes(1);
  });
});
