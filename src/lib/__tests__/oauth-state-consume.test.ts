import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createOAuthState, validateAndConsumeOAuthState } from "@/lib/security/oauth-state";

const ADMIN_ID = 940001;
const OTHER_ADMIN_ID = 940002;

async function cleanup() {
  await prisma.oAuthState.deleteMany({ where: { adminId: { in: [ADMIN_ID, OTHER_ADMIN_ID] } } });
  await prisma.user.deleteMany({ where: { id: { in: [ADMIN_ID, OTHER_ADMIN_ID] } } });
}

beforeAll(async () => {
  await cleanup();
  for (const id of [ADMIN_ID, OTHER_ADMIN_ID]) {
    await prisma.user.create({
      data: { id, name: `OAuth Admin ${id}`, email: `oauth-admin-${id}@rebx.test`, passwordHash: "x", role: "ADMIN" },
    });
  }
});

afterAll(async () => {
  await cleanup();
});

describe("validateAndConsumeOAuthState", () => {
  const redirectUri = "http://localhost:3000/api/admin/social/youtube/callback";

  it("consumes a valid state exactly once", async () => {
    const state = await createOAuthState({ adminId: ADMIN_ID, platform: "YOUTUBE", redirectUri });

    const record = await validateAndConsumeOAuthState({ state, adminId: ADMIN_ID, platform: "YOUTUBE" });
    expect(record.consumedAt).toBeInstanceOf(Date);

    await expect(
      validateAndConsumeOAuthState({ state, adminId: ADMIN_ID, platform: "YOUTUBE" }),
    ).rejects.toThrow(/already been consumed/);
  });

  it("lets only one of several concurrent callbacks succeed", async () => {
    const state = await createOAuthState({ adminId: ADMIN_ID, platform: "FACEBOOK", redirectUri });

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        validateAndConsumeOAuthState({ state, adminId: ADMIN_ID, platform: "FACEBOOK" }),
      ),
    );

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(String(r.reason?.message)).toMatch(/already been consumed/);
    }
  });

  it("rejects another admin's state and does not consume it", async () => {
    const state = await createOAuthState({ adminId: ADMIN_ID, platform: "X", redirectUri });

    await expect(
      validateAndConsumeOAuthState({ state, adminId: OTHER_ADMIN_ID, platform: "X" }),
    ).rejects.toThrow(/Cross-administrator/);

    const row = await prisma.oAuthState.findUnique({ where: { state } });
    expect(row?.consumedAt).toBeNull();
    await expect(validateAndConsumeOAuthState({ state, adminId: ADMIN_ID, platform: "X" })).resolves.toBeTruthy();
  });
});
