/**
 * The website ignores junk filter values, and unpublished listings open only for the
 * people who see them under My Listings.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import { signMobileToken } from "@/lib/mobile-auth";
import { getPublicActiveListings } from "@/lib/data/listings";
import { GET as listingDetail } from "@/app/api/mobile/listings/[id]/route";

type Role = "ADMIN" | "AGENT" | "CUSTOMER" | "DEVELOPER";
const mk = (id: number, role: Role) => ({ id, role, username: null, name: `${role} ${id}`, email: `acc${id}@rebx.test` });
const AGENT = mk(948001, "AGENT");
const DEVELOPER = mk(948002, "DEVELOPER");
const ADMIN = mk(948003, "ADMIN");
const OTHER_AGENT = mk(948004, "AGENT");
const OTHER_DEVELOPER = mk(948005, "DEVELOPER");
const CUSTOMER = mk(948006, "CUSTOMER");
const PEOPLE = [AGENT, DEVELOPER, ADMIN, OTHER_AGENT, OTHER_DEVELOPER, CUSTOMER];
const ACTIVE = 948001;
const DRAFT = 948002;
const CITY = "AccessTestCity";

async function cleanAll() {
  await prisma.listing.deleteMany({ where: { id: { in: [ACTIVE, DRAFT] } } });
  await prisma.user.deleteMany({ where: { id: { in: PEOPLE.map((p) => p.id) } } });
}

beforeAll(async () => {
  await cleanAll();
  for (const p of PEOPLE) await prisma.user.create({ data: { ...p, passwordHash: "x" } });
  const base = { country: "IN", agentId: AGENT.id, developerId: DEVELOPER.id, description: "d", addressLine: "a", city: CITY, price: 5_000_000 };
  await prisma.listing.create({ data: { ...base, id: ACTIVE, title: "Live", slug: "access-live-948001", status: "ACTIVE" } });
  await prisma.listing.create({ data: { ...base, id: DRAFT, title: "Draft", slug: "access-draft-948002", status: "DRAFT" } });
});
afterAll(cleanAll);

const open = async (id: number, who: (typeof PEOPLE)[number] | null) =>
  (
    await listingDetail(
      new Request("http://localhost:3000/api/mobile", {
        headers: who ? { authorization: `Bearer ${await signMobileToken(who)}` } : {},
      }),
      { params: Promise.resolve({ id: String(id) }) },
    )
  ).status;

describe("website filters", () => {
  it("ignores non-numbers and zero, as before", async () => {
    // The listing has no bedroom count, so any bedroom filter would hide it.
    for (const value of [Number("abc"), 0]) {
      const found = await getPublicActiveListings({ city: CITY, minPrice: value, maxPrice: value, bedrooms: value });
      expect(found.map((l) => l.id)).toEqual([ACTIVE]);
    }
  });

  it("still applies real values", async () => {
    expect(await getPublicActiveListings({ city: CITY, minPrice: 6_000_000 })).toHaveLength(0);
    expect(await getPublicActiveListings({ city: CITY, maxPrice: 6_000_000 })).toHaveLength(1);
  });
});

describe("opening a listing in the app", () => {
  it("shows a published listing to anyone", async () => {
    expect(await open(ACTIVE, null)).toBe(200);
  });

  it("shows a draft to its agent, its developer and an admin", async () => {
    for (const who of [AGENT, DEVELOPER, ADMIN]) expect(await open(DRAFT, who)).toBe(200);
  });

  it("hides a draft from everyone else", async () => {
    for (const who of [null, CUSTOMER, OTHER_AGENT, OTHER_DEVELOPER]) expect(await open(DRAFT, who)).toBe(404);
  });
});
