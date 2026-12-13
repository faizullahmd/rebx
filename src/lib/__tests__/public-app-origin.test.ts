import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { getPublicAppOrigin } from "@/lib/security/oauth-state";
import { GET as propertyRedirect } from "@/app/(public)/p/[slug]/route";
import { GET as mapRedirect } from "@/app/(public)/map/[slug]/route";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/prisma", () => ({
  prisma: { listing: { findUnique: vi.fn() } },
}));

const mk = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, { headers });

describe("getPublicAppOrigin", () => {
  beforeEach(() => {
    vi.stubEnv("NEXTAUTH_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("prefers NEXTAUTH_URL (trailing slash stripped) over any request header", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://rebx.app/");
    const req = mk("http://localhost:8080/x", {
      "x-forwarded-host": "evil.example",
      host: "evil.example",
    });
    expect(getPublicAppOrigin(req)).toBe("https://rebx.app");
  });

  it("falls back to NEXT_PUBLIC_APP_URL when NEXTAUTH_URL is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.com");
    expect(getPublicAppOrigin(mk("http://localhost:8080/x"))).toBe(
      "https://app.example.com"
    );
  });

  it("uses x-forwarded-host and x-forwarded-proto when no env var is set", () => {
    const req = mk("http://localhost:8080/x", {
      "x-forwarded-host": "rebx.app, internal",
      "x-forwarded-proto": "https, http",
    });
    expect(getPublicAppOrigin(req)).toBe("https://rebx.app");
  });

  it("defaults the forwarded protocol to https", () => {
    const req = mk("http://localhost:8080/x", { "x-forwarded-host": "rebx.app" });
    expect(getPublicAppOrigin(req)).toBe("https://rebx.app");
  });

  it("uses a non-local Host header when no forwarded headers exist", () => {
    const req = mk("http://localhost:8080/x", { host: "rebx.app" });
    expect(getPublicAppOrigin(req)).toBe("https://rebx.app");
  });

  it("keeps the request origin for local development", () => {
    const req = mk("http://localhost:3000/x", { host: "localhost:3000" });
    expect(getPublicAppOrigin(req)).toBe("http://localhost:3000");
  });
});

describe("short-link redirects behind a reverse proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXTAUTH_URL", "https://rebx.app");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("/p/[slug] redirects to the public origin, not the internal one", async () => {
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      slug: "villa-1",
      status: "ACTIVE",
    } as never);
    const req = new NextRequest("http://localhost:8080/p/villa-1");
    const res = await propertyRedirect(req, {
      params: Promise.resolve({ slug: "villa-1" }),
    });
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).origin).toBe("https://rebx.app");
    expect(res.headers.get("location")).toContain("/listings/villa-1");
  });

  it("/map/[slug] fallback (no location data) redirects to the public origin", async () => {
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      slug: "villa-2",
      title: "",
      status: "ACTIVE",
      latitude: null,
      longitude: null,
      addressLine: null,
      city: null,
      state: null,
      postalCode: null,
      country: null,
    } as never);
    const req = new NextRequest("http://localhost:8080/map/villa-2");
    const res = await mapRedirect(req, {
      params: Promise.resolve({ slug: "villa-2" }),
    });
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).origin).toBe("https://rebx.app");
    expect(res.headers.get("location")).toContain("/listings/villa-2");
  });
});
