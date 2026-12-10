import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET as propertyRedirect } from "@/app/(public)/p/[slug]/route";
import { GET as mapRedirect } from "@/app/(public)/map/[slug]/route";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    listing: {
      findUnique: vi.fn(),
    },
  },
}));

describe("Public Short URL Redirect Routes (Phase 2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /* =====================================================================
   * Task 1: Property Details Redirect: /p/[slug]
   * ===================================================================== */
  describe("GET /p/[slug] — Property Details Redirect", () => {
    it("1. returns 307 redirect for valid ACTIVE listing", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest("https://rebx.app/p/svadha-mackennas-106lo6");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toContain("/listings/svadha-mackennas-106lo6");
    });

    it("2. returns 307 redirect for valid UNDER_OFFER listing", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "under-offer-villa-abc123",
        status: "UNDER_OFFER",
      } as any);

      const req = new NextRequest("https://rebx.app/p/under-offer-villa-abc123");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "under-offer-villa-abc123" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toContain("/listings/under-offer-villa-abc123");
    });

    it("3. returns 404 for invalid / non-existent slug", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce(null);

      const req = new NextRequest("https://rebx.app/p/non-existent-slug");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "non-existent-slug" }),
      });

      expect(res.status).toBe(404);
    });

    it("4. returns 404 for DRAFT listing to public visitor", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "draft-property-xyz789",
        status: "DRAFT",
      } as any);

      const req = new NextRequest("https://rebx.app/p/draft-property-xyz789");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "draft-property-xyz789" }),
      });

      expect(res.status).toBe(404);
    });

    it("5. returns 404 for ARCHIVED listing", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "archived-property-old123",
        status: "ARCHIVED",
      } as any);

      const req = new NextRequest("https://rebx.app/p/archived-property-old123");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "archived-property-old123" }),
      });

      expect(res.status).toBe(404);
    });

    it("6. returns 404 for deleted listing (null in db)", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce(null);

      const req = new NextRequest("https://rebx.app/p/deleted-property-del123");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "deleted-property-del123" }),
      });

      expect(res.status).toBe(404);
    });

    it("7. appends default WhatsApp UTM parameters when none provided", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest("https://rebx.app/p/svadha-mackennas-106lo6");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toBe(
        "https://rebx.app/listings/svadha-mackennas-106lo6?utm_source=whatsapp&utm_medium=agent_share"
      );
    });

    it("8. preserves allowlisted tracking parameters (utm_campaign, utm_term, utm_content)", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest(
        "https://rebx.app/p/svadha-mackennas-106lo6?utm_source=whatsapp&utm_medium=status_broadcast&utm_campaign=diwali2026&utm_term=luxury&utm_content=hero_banner"
      );
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      const url = new URL(location!);
      expect(url.pathname).toBe("/listings/svadha-mackennas-106lo6");
      expect(url.searchParams.get("utm_source")).toBe("whatsapp");
      expect(url.searchParams.get("utm_medium")).toBe("status_broadcast");
      expect(url.searchParams.get("utm_campaign")).toBe("diwali2026");
      expect(url.searchParams.get("utm_term")).toBe("luxury");
      expect(url.searchParams.get("utm_content")).toBe("hero_banner");
    });

    it("9. strips arbitrary external redirect or tracking parameters", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest(
        "https://rebx.app/p/svadha-mackennas-106lo6?redirect=https://evil.com&token=secret123&foo=bar"
      );
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      const url = new URL(location!);
      expect(url.origin).toBe("https://rebx.app");
      expect(url.pathname).toBe("/listings/svadha-mackennas-106lo6");
      expect(url.searchParams.get("redirect")).toBeNull();
      expect(url.searchParams.get("token")).toBeNull();
      expect(url.searchParams.get("foo")).toBeNull();
      expect(url.searchParams.get("utm_source")).toBe("whatsapp");
      expect(url.searchParams.get("utm_medium")).toBe("agent_share");
    });
  });

  /* =====================================================================
   * Task 2: Property Location Redirect: /map/[slug]
   * ===================================================================== */
  describe("GET /map/[slug] — Property Location Redirect", () => {
    it("1. redirects to Google Maps coordinate URL when valid coordinates are present", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: 17.4612,
        longitude: 78.2934,
        addressLine: "Tellapur",
        city: "Hyderabad",
        state: "Telangana",
        postalCode: "502032",
        country: "India",
      } as any);

      const req = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toBe("https://www.google.com/maps/search/?api=1&query=17.4612,78.2934");
    });

    it("2. redirects to address-based Google Maps URL when coordinates are missing", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: null,
        longitude: null,
        addressLine: "Tellapur",
        city: "Hyderabad",
        state: "Telangana",
        postalCode: "502032",
        country: "India",
      } as any);

      const req = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toContain("https://www.google.com/maps/search/?api=1&query=");
      expect(location).toContain(encodeURIComponent("Tellapur"));
      expect(location).toContain(encodeURIComponent("Hyderabad"));
    });

    it("3. safely redirects to listing details page if no location info exists", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "no-location-listing-123",
        title: "",
        status: "ACTIVE",
        latitude: null,
        longitude: null,
        addressLine: "",
        city: "",
        state: null,
        postalCode: null,
        country: "",
      } as any);

      const req = new NextRequest("https://rebx.app/map/no-location-listing-123");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "no-location-listing-123" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toBe("https://rebx.app/listings/no-location-listing-123");
    });

    it("4. returns 404 for invalid slug", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce(null);

      const req = new NextRequest("https://rebx.app/map/invalid-slug-404");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "invalid-slug-404" }),
      });

      expect(res.status).toBe(404);
    });

    it("5. returns 404 for unavailable listings (DRAFT, ARCHIVED)", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "draft-property-map",
        title: "Draft Property",
        status: "DRAFT",
        latitude: 17.46,
        longitude: 78.29,
      } as any);

      const req = new NextRequest("https://rebx.app/map/draft-property-map");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "draft-property-map" }),
      });

      expect(res.status).toBe(404);
    });

    it("6. falls back to address when coordinates are malformed (e.g. 0,0 or out of bounds)", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "malformed-coords-prop",
        title: "Sunshine Tower",
        status: "ACTIVE",
        latitude: 0,
        longitude: 0,
        addressLine: "Bandra West",
        city: "Mumbai",
        state: "Maharashtra",
        postalCode: "400050",
        country: "India",
      } as any);

      const req = new NextRequest("https://rebx.app/map/malformed-coords-prop");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "malformed-coords-prop" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toContain("https://www.google.com/maps/search/?api=1&query=");
      expect(location).toContain(encodeURIComponent("Bandra West"));
      // Must NOT use 0,0
      expect(location).not.toContain("query=0,0");
    });

    it("7. ignores user-supplied redirect query params and never redirects externally", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: 17.4612,
        longitude: 78.2934,
      } as any);

      const req = new NextRequest(
        "https://rebx.app/map/svadha-mackennas-106lo6?redirect=https://phishing.com&url=https://attacker.org"
      );
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const location = res.headers.get("location");
      expect(location).toBe("https://www.google.com/maps/search/?api=1&query=17.4612,78.2934");
      expect(location).not.toContain("phishing.com");
      expect(location).not.toContain("attacker.org");
    });
  });
});
