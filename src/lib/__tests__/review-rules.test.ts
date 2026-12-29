/**
 * Only signed-in customers can write reviews, and a review stays hidden until an admin
 * verifies it. Covers the web action and the mobile routes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; name: string; role: string } } }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => session.current) }));

import { prisma } from "@/lib/prisma";
import { signMobileToken } from "@/lib/mobile-auth";
import { submitAgentReview } from "@/lib/actions/reviews";
import { GET as listReviews, POST as postReview } from "@/app/api/mobile/listings/[id]/reviews/route";
import { GET as portfolio } from "@/app/api/mobile/portfolio/[username]/route";

type Role = "AGENT" | "CUSTOMER";
const mk = (id: number, role: Role, username: string | null = null) => ({
  id,
  role,
  username,
  name: `${role} ${id}`,
  email: `rev${id}@rebx.test`,
});
const AGENT = mk(946501, "AGENT", "rev-agent-946501");
const OTHER_AGENT = mk(946502, "AGENT", "rev-agent-946502");
const CUSTOMER = mk(946503, "CUSTOMER");
const PEOPLE = [AGENT, OTHER_AGENT, CUSTOMER];
const LISTING = 946501;
const COMMENT = "Very helpful throughout.";

const signIn = (who: (typeof PEOPLE)[number] | null) => {
  session.current = who ? { user: { id: String(who.id), name: who.name, role: who.role } } : null;
};
const ctx = { params: Promise.resolve({ id: String(LISTING) }) };
async function mobilePost(who: (typeof PEOPLE)[number] | null, body: unknown) {
  return postReview(
    new Request("http://localhost:3000/api/mobile", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(who ? { authorization: `Bearer ${await signMobileToken(who)}` } : {}),
      },
      body: JSON.stringify(body),
    }),
    ctx,
  );
}
const web = (extra: Record<string, unknown> = {}) =>
  submitAgentReview({ agentId: AGENT.id, listingId: LISTING, rating: 4, comment: COMMENT, ...extra });
const stored = () => prisma.review.findMany({ where: { agentId: { in: [AGENT.id, OTHER_AGENT.id] } } });

async function cleanAll() {
  await prisma.review.deleteMany({ where: { agentId: { in: PEOPLE.map((p) => p.id) } } });
  await prisma.deal.deleteMany({ where: { agentId: AGENT.id } });
  await prisma.listing.deleteMany({ where: { id: LISTING } });
  await prisma.user.deleteMany({ where: { id: { in: PEOPLE.map((p) => p.id) } } });
}

beforeAll(async () => {
  await cleanAll();
  for (const p of PEOPLE) await prisma.user.create({ data: { ...p, passwordHash: "x" } });
  await prisma.listing.create({
    data: { id: LISTING, title: "Review test", slug: "review-test-946501", country: "IN", agentId: AGENT.id, status: "ACTIVE", description: "d", addressLine: "a", city: "c" },
  });
});
beforeEach(async () => {
  await prisma.review.deleteMany({ where: { agentId: { in: PEOPLE.map((p) => p.id) } } });
  await prisma.deal.deleteMany({ where: { agentId: AGENT.id } });
  signIn(null);
});
afterAll(cleanAll);

describe("web reviews", () => {
  it("rejects a visitor who is not logged in", async () => {
    expect(await web()).toMatchObject({ success: false });
    expect(await stored()).toHaveLength(0);
  });

  it("rejects agents, including reviewing themselves", async () => {
    for (const who of [AGENT, OTHER_AGENT]) {
      signIn(who);
      expect(await web()).toMatchObject({ success: false });
    }
    expect(await stored()).toHaveLength(0);
  });

  it("saves unverified, under the account's own name and not a claimed one", async () => {
    signIn(CUSTOMER);
    expect(await web({ name: "Someone Else", role: "Verified Buyer" })).toEqual({ success: true });
    expect(await stored()).toMatchObject([{ name: CUSTOMER.name, role: "Customer", isVerified: false, rating: 4 }]);
  });

  it("calls the reviewer a buyer only after a won deal with that agent", async () => {
    await prisma.deal.create({
      data: {
        listingId: LISTING,
        agentId: AGENT.id,
        customerId: CUSTOMER.id,
        contactName: CUSTOMER.name,
        contactEmail: CUSTOMER.email,
        stage: "CLOSED_WON",
      },
    });
    signIn(CUSTOMER);
    await web();
    expect(await stored()).toMatchObject([{ role: "Verified Buyer", isVerified: false }]);
  });

  it("rejects a listing that belongs to another agent, and bad input", async () => {
    signIn(CUSTOMER);
    expect(await web({ agentId: OTHER_AGENT.id })).toMatchObject({ success: false });
    expect(await web({ comment: "  " })).toMatchObject({ success: false });
    expect(await web({ rating: 50 })).toMatchObject({ success: false });
    expect(await web({ communicationRating: 1000 })).toMatchObject({ success: false });
    expect(await stored()).toHaveLength(0);
  });
});

describe("mobile reviews", () => {
  it("requires a signed-in customer", async () => {
    expect((await mobilePost(null, { comment: COMMENT })).status).toBe(401);
    expect((await mobilePost(AGENT, { comment: COMMENT })).status).toBe(403);
    expect(await stored()).toHaveLength(0);
  });

  it("saves unverified", async () => {
    const res = await mobilePost(CUSTOMER, { rating: 5, comment: COMMENT });
    expect(res.status).toBe(201);
    expect(await stored()).toMatchObject([{ isVerified: false, name: CUSTOMER.name }]);
  });

  it("shows only verified reviews on the listing and portfolio", async () => {
    const base = { agentId: AGENT.id, listingId: LISTING, rating: 5, comment: COMMENT };
    await prisma.review.create({ data: { ...base, name: "Shown", isVerified: true } });
    await prisma.review.create({ data: { ...base, name: "Hidden", isVerified: false, rating: 1 } });

    const list = await (await listReviews(new Request("http://localhost:3000"), ctx)).json();
    expect(list.data.map((r: { name: string }) => r.name)).toEqual(["Shown"]);

    const page = await (
      await portfolio(new Request("http://localhost:3000"), { params: Promise.resolve({ username: AGENT.username! }) })
    ).json();
    expect(page.data).toMatchObject({ reviewCount: 1, avgRating: 5 });
    expect(page.data.reviews.map((r: { name: string }) => r.name)).toEqual(["Shown"]);
  });
});
