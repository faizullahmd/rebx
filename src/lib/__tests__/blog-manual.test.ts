import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const {
  mockAuth,
  mockUserFindUnique,
  mockBlogPostFindUnique,
  mockBlogPostCreate,
  mockAdminAuditLogCreate,
  mockTransaction,
  mockUploadToSpaces,
  mockGetSpacesConfigOptional,
} = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockUserFindUnique: vi.fn(),
  mockBlogPostFindUnique: vi.fn(),
  mockBlogPostCreate: vi.fn(),
  mockAdminAuditLogCreate: vi.fn(),
  mockTransaction: vi.fn(),
  mockUploadToSpaces: vi.fn(),
  mockGetSpacesConfigOptional: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: mockAuth,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: mockUserFindUnique },
    blogPost: {
      findUnique: mockBlogPostFindUnique,
      create: mockBlogPostCreate,
    },
    adminAuditLog: {
      create: mockAdminAuditLogCreate,
    },
    $transaction: mockTransaction,
  },
}));

vi.mock("@/lib/blog/images", () => ({
  defaultUploadBlogImageToSpaces: mockUploadToSpaces,
}));

vi.mock("@/lib/storage", () => ({
  getSpacesConfigOptional: mockGetSpacesConfigOptional,
  describeStorageError: (e: unknown) =>
    e instanceof Error ? e.message : "Storage error",
}));

import { createManualBlogPost } from "@/lib/blog/manual";
import { POST as postManualBlog } from "@/app/api/admin/blog/manual/route";
import { POST as postUploadImage } from "@/app/api/admin/blog/upload-image/route";

const ADMIN_USER = { id: 1, email: "admin@rebx.dev", role: "ADMIN" as const };

function makeValidManualPayload(overrides: Record<string, unknown> = {}) {
  return {
    title: "Important Legal Documents Before Buying a Flat",
    slug: "legal-documents-before-buying-a-flat",
    excerpt:
      "Learn which important documents to verify before purchasing a flat in India.",
    content:
      "## Introduction\n\nBuying a flat in India is a major financial decision. Before paying any token amount, homebuyers should verify the Title Deed, Encumbrance Certificate, RERA registration, and Occupancy Certificate so the purchase stays legally safe.\n\n## Conclusion\n\nAlways verify these documents carefully.",
    seoTitle: "Legal Documents to Check Before Buying a Flat | REBX",
    metaDescription:
      "Understand the important legal documents and RERA records to verify before buying a flat in India.",
    category: "Buyer Guide",
    tags: ["Real Estate", "Home Buying"],
    keywords: ["property documents", "flat purchase"],
    images: [
      {
        type: "cover",
        alt: "Indian homebuyer reviewing property documents",
        prompt: "Photorealistic Indian real-estate editorial photograph...",
      },
      {
        type: "inline",
        section: "Introduction",
        alt: "Property documents being reviewed",
        prompt: "Bright natural photorealistic Indian real-estate editorial photograph...",
      },
    ],
    ...overrides,
  };
}

describe("Manual Blog Creation", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.GEMINI_API_KEY;

    mockAuth.mockResolvedValue({ user: { id: "1" } });
    mockUserFindUnique.mockResolvedValue(ADMIN_USER);
    mockBlogPostFindUnique.mockResolvedValue(null);
    mockAdminAuditLogCreate.mockResolvedValue({ id: "audit_1" });
    mockTransaction.mockImplementation(async (fn) =>
      fn({
        blogPost: {
          create: mockBlogPostCreate,
        },
        adminAuditLog: {
          create: mockAdminAuditLogCreate,
        },
      })
    );
    mockBlogPostCreate.mockImplementation(async ({ data }) => ({
      id: "blog_manual_1",
      ...data,
    }));
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("creates a manual BlogPost as PENDING_REVIEW without GEMINI_API_KEY or VideoProject", async () => {
    expect(process.env.GEMINI_API_KEY).toBeUndefined();

    const res = await postManualBlog(
      new Request("http://localhost:3000/api/admin/blog/manual", {
        method: "POST",
        body: JSON.stringify(makeValidManualPayload()),
      })
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(mockBlogPostCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PENDING_REVIEW",
          sourceProjectId: null,
          sourceSocialJobId: null,
          coverImageUrl: null,
          images: [],
        }),
      })
    );
    const createdArgs = mockBlogPostCreate.mock.calls[0][0];
    expect(createdArgs.data.sourceSnapshot.imagePrompts).toHaveLength(2);
    expect(mockAdminAuditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "BLOG_CREATED_MANUAL" }),
      })
    );
  });

  it("generates a unique slug when omitted and handles P2002 duplicate slug conflict", async () => {
    const withoutSlug = makeValidManualPayload();
    delete (withoutSlug as Record<string, unknown>).slug;

    const created = await createManualBlogPost(withoutSlug, ADMIN_USER);
    expect(created.slug).toBe("important-legal-documents-before-buying-a-flat");

    mockBlogPostFindUnique.mockResolvedValueOnce({ id: "existing_1" });
    const suffixed = await createManualBlogPost(withoutSlug, ADMIN_USER);
    expect(suffixed.slug).toMatch(/^important-legal-documents-before-buying-a-flat-/);

    mockBlogPostCreate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint", {
        code: "P2002",
        clientVersion: "6.19.3",
      })
    );
    await expect(createManualBlogPost(withoutSlug, ADMIN_USER)).rejects.toMatchObject({
      statusCode: 409,
      code: "SLUG_CONFLICT",
    });
  });

  it("rejects invalid JSON, missing required fields, and unsafe image URLs", async () => {
    const badJsonRes = await postManualBlog(
      new Request("http://localhost:3000/api/admin/blog/manual", {
        method: "POST",
        body: "{not-valid-json",
      })
    );
    expect(badJsonRes.status).toBe(400);

    const missingFieldsRes = await postManualBlog(
      new Request("http://localhost:3000/api/admin/blog/manual", {
        method: "POST",
        body: JSON.stringify({ title: "Too short" }),
      })
    );
    expect(missingFieldsRes.status).toBe(400);

    const unsafeUrlRes = await postManualBlog(
      new Request("http://localhost:3000/api/admin/blog/manual", {
        method: "POST",
        body: JSON.stringify(
          makeValidManualPayload({
            images: [
              {
                type: "cover",
                alt: "Bad URL",
                url: "javascript:alert(1)",
              },
            ],
          })
        ),
      })
    );
    expect(unsafeUrlRes.status).toBe(400);
  });

  it("enforces ADMIN-only authorization on manual creation and image upload APIs", async () => {
    mockAuth.mockResolvedValueOnce(null);
    const unauth = await postManualBlog(
      new Request("http://localhost:3000/api/admin/blog/manual", {
        method: "POST",
        body: JSON.stringify(makeValidManualPayload()),
      })
    );
    expect(unauth.status).toBe(401);

    mockAuth.mockResolvedValueOnce({ user: { id: "2001" } });
    mockUserFindUnique.mockResolvedValueOnce({
      id: 2001,
      email: "agent@rebx.dev",
      role: "AGENT",
    });
    const forbidden = await postUploadImage(
      new NextRequest("http://localhost:3000/api/admin/blog/upload-image", {
        method: "POST",
      })
    );
    expect(forbidden.status).toBe(403);
  });

  it("uploads manual blog images to DigitalOcean Spaces when configured and rejects invalid types", async () => {
    mockGetSpacesConfigOptional.mockReturnValue({
      key: "k",
      secret: "s",
      region: "blr1",
      bucket: "rebx-spaces",
      cdnEndpoint: null,
    });
    mockUploadToSpaces.mockResolvedValue("https://rebx-spaces.blr1.digitaloceanspaces.com/blog/manual/cover.png");

    const goodForm = new FormData();
    goodForm.append(
      "file",
      new File([new Uint8Array([137, 80, 78, 71])], "cover.png", { type: "image/png" })
    );
    const okRes = await postUploadImage(
      new NextRequest("http://localhost:3000/api/admin/blog/upload-image", {
        method: "POST",
        body: goodForm,
      })
    );
    expect(okRes.status).toBe(201);
    const okJson = await okRes.json();
    expect(okJson.data.storage).toBe("spaces");
    expect(okJson.data.url).toContain("digitaloceanspaces.com");

    const badForm = new FormData();
    badForm.append(
      "file",
      new File(["<script>alert(1)</script>"], "bad.svg", { type: "image/svg+xml" })
    );
    const badRes = await postUploadImage(
      new NextRequest("http://localhost:3000/api/admin/blog/upload-image", {
        method: "POST",
        body: badForm,
      })
    );
    expect(badRes.status).toBe(400);
  });
});
