import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetMobileAuthUser,
  mockDealFindUnique,
  mockDealMessageFindFirst,
  mockDealMessageUpdateMany,
  mockDealMessageCreate,
  mockDealUpdate,
  mockTransaction,
} = vi.hoisted(() => ({
  mockGetMobileAuthUser: vi.fn(),
  mockDealFindUnique: vi.fn(),
  mockDealMessageFindFirst: vi.fn(),
  mockDealMessageUpdateMany: vi.fn(),
  mockDealMessageCreate: vi.fn(),
  mockDealUpdate: vi.fn(),
  mockTransaction: vi.fn(),
}));

vi.mock("@/lib/mobile-auth", () => ({
  getMobileAuthUser: mockGetMobileAuthUser,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    deal: {
      findUnique: mockDealFindUnique,
      update: mockDealUpdate,
    },
    dealMessage: {
      findFirst: mockDealMessageFindFirst,
      updateMany: mockDealMessageUpdateMany,
      create: mockDealMessageCreate,
    },
    $transaction: mockTransaction,
  },
}));

import { PATCH } from "@/app/api/mobile/deals/[id]/offers/route";

function makeReq(body: Record<string, unknown>) {
  return new Request("http://localhost:3000/api/mobile/deals/10/offers", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const baseDeal = {
  id: 10,
  agentId: 2,
  customerId: 1,
  contactEmail: "buyer@example.com",
  listing: { agentId: 2, currency: "INR" },
};

describe("PATCH /api/mobile/deals/[id]/offers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransaction.mockImplementation(async (arg: unknown) => {
      if (typeof arg === "function") {
        return arg({
          dealMessage: {
            updateMany: mockDealMessageUpdateMany,
            create: mockDealMessageCreate,
          },
          deal: {
            update: mockDealUpdate,
          },
        });
      }
      return Promise.all(arg as Promise<unknown>[]);
    });
  });

  it("blocks a customer from accepting their own offer", async () => {
    mockGetMobileAuthUser.mockResolvedValue({
      id: 1,
      role: "CUSTOMER",
      email: "buyer@example.com",
    });
    mockDealFindUnique.mockResolvedValue(baseDeal);
    mockDealMessageFindFirst.mockResolvedValue({
      id: 55,
      dealId: 10,
      type: "OFFER",
      senderId: 1,
      senderRole: "CUSTOMER",
      amount: 1,
      offerStatus: "PENDING",
      expiresAt: null,
    });

    const res = await PATCH(makeReq({ messageId: 55, decision: "ACCEPTED" }), {
      params: Promise.resolve({ id: "10" }),
    });
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/cannot accept your own offer/i);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("blocks a customer from rejecting their own offer", async () => {
    mockGetMobileAuthUser.mockResolvedValue({
      id: 1,
      role: "CUSTOMER",
      email: "buyer@example.com",
    });
    mockDealFindUnique.mockResolvedValue(baseDeal);
    mockDealMessageFindFirst.mockResolvedValue({
      id: 55,
      dealId: 10,
      type: "OFFER",
      senderId: 1,
      senderRole: "CUSTOMER",
      amount: 5000000,
      offerStatus: "PENDING",
      expiresAt: null,
    });

    const res = await PATCH(makeReq({ messageId: 55, decision: "REJECTED" }), {
      params: Promise.resolve({ id: "10" }),
    });
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/cannot reject your own offer/i);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("blocks an agent from accepting their own offer", async () => {
    mockGetMobileAuthUser.mockResolvedValue({
      id: 2,
      role: "AGENT",
      email: "agent@example.com",
    });
    mockDealFindUnique.mockResolvedValue(baseDeal);
    mockDealMessageFindFirst.mockResolvedValue({
      id: 56,
      dealId: 10,
      type: "OFFER",
      senderId: 2,
      senderRole: "AGENT",
      amount: 9000000,
      offerStatus: "PENDING",
      expiresAt: null,
    });

    const res = await PATCH(makeReq({ messageId: 56, decision: "ACCEPTED" }), {
      params: Promise.resolve({ id: "10" }),
    });

    expect(res.status).toBe(403);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("marks an expired offer as EXPIRED and rejects acceptance with 409", async () => {
    mockGetMobileAuthUser.mockResolvedValue({
      id: 2,
      role: "AGENT",
      email: "agent@example.com",
    });
    mockDealFindUnique.mockResolvedValue(baseDeal);
    mockDealMessageFindFirst.mockResolvedValue({
      id: 57,
      dealId: 10,
      type: "OFFER",
      senderId: 1,
      senderRole: "CUSTOMER",
      amount: 5000000,
      offerStatus: "PENDING",
      expiresAt: new Date(Date.now() - 60_000),
    });
    mockDealMessageUpdateMany.mockResolvedValue({ count: 1 });
    mockDealMessageCreate.mockResolvedValue({});

    const res = await PATCH(makeReq({ messageId: 57, decision: "ACCEPTED" }), {
      params: Promise.resolve({ id: "10" }),
    });
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/expired/i);
    expect(json.data).toEqual({ messageId: 57, offerStatus: "EXPIRED" });
    expect(mockDealMessageUpdateMany).toHaveBeenCalledWith({
      where: { id: 57, offerStatus: "PENDING" },
      data: { offerStatus: "EXPIRED" },
    });
    expect(mockDealMessageCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dealId: 10,
          senderRole: "SYSTEM",
          type: "EVENT",
        }),
      })
    );
    expect(mockDealUpdate).not.toHaveBeenCalled();
  });

  it("allows the other party to accept a valid non-expired offer", async () => {
    mockGetMobileAuthUser.mockResolvedValue({
      id: 2,
      role: "AGENT",
      email: "agent@example.com",
    });
    mockDealFindUnique.mockResolvedValue(baseDeal);
    mockDealMessageFindFirst.mockResolvedValue({
      id: 58,
      dealId: 10,
      type: "OFFER",
      senderId: 1,
      senderRole: "CUSTOMER",
      amount: 5000000,
      offerStatus: "PENDING",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockDealMessageUpdateMany.mockResolvedValue({ count: 1 });
    mockDealMessageCreate.mockResolvedValue({});
    mockDealUpdate.mockResolvedValue({});

    const res = await PATCH(makeReq({ messageId: 58, decision: "ACCEPTED" }), {
      params: Promise.resolve({ id: "10" }),
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({
      success: true,
      data: {
        messageId: 58,
        offerStatus: "ACCEPTED",
        nextStage: "UNDER_CONTRACT",
      },
    });
    expect(mockDealUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10 },
        data: expect.objectContaining({
          stage: "UNDER_CONTRACT",
          offerAmount: 5000000,
        }),
      })
    );
  });

  it("returns 409 when a concurrent request already updated the offer", async () => {
    mockGetMobileAuthUser.mockResolvedValue({
      id: 2,
      role: "AGENT",
      email: "agent@example.com",
    });
    mockDealFindUnique.mockResolvedValue(baseDeal);
    mockDealMessageFindFirst.mockResolvedValue({
      id: 59,
      dealId: 10,
      type: "OFFER",
      senderId: 1,
      senderRole: "CUSTOMER",
      amount: 5000000,
      offerStatus: "PENDING",
      expiresAt: null,
    });
    mockDealMessageUpdateMany.mockResolvedValue({ count: 0 });

    const res = await PATCH(makeReq({ messageId: 59, decision: "ACCEPTED" }), {
      params: Promise.resolve({ id: "10" }),
    });

    expect(res.status).toBe(409);
    expect(mockDealUpdate).not.toHaveBeenCalled();
  });
});
