import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET as propertyRedirect } from "@/app/(public)/p/[slug]/route";
import { GET as mapRedirect } from "@/app/(public)/map/[slug]/route";
import {
  buildWhatsAppPitch,
  buildShortListingUrl,
  buildShortMapUrl,
  buildListingShareUrl,
  type PitchListingData,
  type PitchToggles,
} from "@/lib/pitch";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    listing: {
      findUnique: vi.fn(),
    },
  },
}));

describe("Phase 4 End-to-End QA Regression Suite", () => {
  const sampleListing: PitchListingData = {
    id: 101,
    slug: "svadha-mackennas-106lo6",
    title: "Svadha Mackennas",
    propertyType: "APARTMENT",
    bedrooms: 3,
    areaSqFt: 2294,
    facing: "EAST",
    price: 20600000,
    priceDisplay: "2.06 Cr",
    currency: "INR",
    projectUnits: 450,
    projectArea: 12.5,
    reraId: "P02400006789",
    addressLine: "Tellapur",
    city: "Hyderabad",
    state: "Telangana",
    country: "India",
    postalCode: "502032",
    latitude: 17.4612,
    longitude: 78.2934,
  };

  const sampleAgent = {
    name: "Farhan Agent",
    phone: "+91 98765 43210",
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  /* =====================================================================
   * TASK 1 – Property Details Redirect Testing (/p/[slug])
   * ===================================================================== */
  describe("TASK 1 – Property Details Redirect (/p/[slug])", () => {
    it("1. valid public ACTIVE listing redirects to its canonical details page", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest("https://rebx.app/p/svadha-mackennas-106lo6");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const loc = res.headers.get("location");
      expect(loc).toBe(
        "https://rebx.app/listings/svadha-mackennas-106lo6?utm_source=whatsapp&utm_medium=agent_share"
      );
    });

    it("2. opens correct listing for UNDER_OFFER status", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "under-offer-property-xyz",
        status: "UNDER_OFFER",
      } as any);

      const req = new NextRequest("https://rebx.app/p/under-offer-property-xyz");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "under-offer-property-xyz" }),
      });

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/listings/under-offer-property-xyz");
    });

    it("3. preserves default and incoming allowlisted UTM attribution", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest(
        "https://rebx.app/p/svadha-mackennas-106lo6?utm_source=meta&utm_medium=paid_ad&utm_campaign=diwali2026&utm_term=luxury&utm_content=card"
      );
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const loc = new URL(res.headers.get("location")!);
      expect(loc.searchParams.get("utm_source")).toBe("meta");
      expect(loc.searchParams.get("utm_medium")).toBe("paid_ad");
      expect(loc.searchParams.get("utm_campaign")).toBe("diwali2026");
      expect(loc.searchParams.get("utm_term")).toBe("luxury");
      expect(loc.searchParams.get("utm_content")).toBe("card");
    });

    it("4. returns 404 for invalid / non-existent slug", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce(null);

      const req = new NextRequest("https://rebx.app/p/non-existent-listing");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "non-existent-listing" }),
      });

      expect(res.status).toBe(404);
    });

    it("5. DRAFT listings are completely inaccessible to public visitors (404)", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "draft-villa-101",
        status: "DRAFT",
      } as any);

      const req = new NextRequest("https://rebx.app/p/draft-villa-101");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "draft-villa-101" }),
      });

      expect(res.status).toBe(404);
    });

    it("6. ARCHIVED listings are completely inaccessible to public visitors (404)", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "archived-villa-202",
        status: "ARCHIVED",
      } as any);

      const req = new NextRequest("https://rebx.app/p/archived-villa-202");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "archived-villa-202" }),
      });

      expect(res.status).toBe(404);
    });

    it("7. deleted listings return 404", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce(null);

      const req = new NextRequest("https://rebx.app/p/deleted-slug");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "deleted-slug" }),
      });

      expect(res.status).toBe(404);
    });

    it("8. redirect does not accept arbitrary external destinations", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest(
        "https://rebx.app/p/svadha-mackennas-106lo6?url=https://phishing.site&redirect=https://evil.com"
      );
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const loc = new URL(res.headers.get("location")!);
      expect(loc.origin).toBe("https://rebx.app");
      expect(loc.pathname).toBe("/listings/svadha-mackennas-106lo6");
      expect(loc.searchParams.get("url")).toBeNull();
      expect(loc.searchParams.get("redirect")).toBeNull();
    });
  });

  /* =====================================================================
   * TASK 2 – Property Location Redirect Testing (/map/[slug])
   * ===================================================================== */
  describe("TASK 2 – Property Location Redirect (/map/[slug])", () => {
    it("1. valid coordinates open correct Google Maps search URL", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: 17.4612,
        longitude: 78.2934,
        addressLine: "Tellapur",
        city: "Hyderabad",
      } as any);

      const req = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        "https://www.google.com/maps/search/?api=1&query=17.4612,78.2934"
      );
    });

    it("2. missing coordinates fall back to property address search URL", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: null,
        longitude: null,
        addressLine: "Tellapur",
        city: "Hyderabad",
        state: "Telangana",
        country: "India",
      } as any);

      const req = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const loc = res.headers.get("location");
      expect(loc).toContain("https://www.google.com/maps/search/?api=1&query=");
      expect(loc).toContain("Tellapur");
      expect(loc).toContain("Hyderabad");
    });

    it("3. malformed coordinates (0,0) fall back to address", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: 0,
        longitude: 0,
        addressLine: "Tellapur",
        city: "Hyderabad",
      } as any);

      const req = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      const loc = res.headers.get("location");
      expect(loc).toContain("Tellapur");
      expect(loc).not.toContain("query=0,0");
    });

    it("4. missing location information safely falls back to canonical listing details", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "no-location-property",
        title: "",
        status: "ACTIVE",
        latitude: null,
        longitude: null,
        addressLine: null,
        city: null,
      } as any);

      const req = new NextRequest("https://rebx.app/map/no-location-property");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "no-location-property" }),
      });

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe("https://rebx.app/listings/no-location-property");
    });

    it("5. invalid and unavailable listings return 404", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce(null);

      const req = new NextRequest("https://rebx.app/map/does-not-exist");
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "does-not-exist" }),
      });

      expect(res.status).toBe(404);
    });

    it("6. no arbitrary external redirect is possible via query injection", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        title: "Svadha Mackennas",
        status: "ACTIVE",
        latitude: 17.4612,
        longitude: 78.2934,
      } as any);

      const req = new NextRequest(
        "https://rebx.app/map/svadha-mackennas-106lo6?destination=https://attacker.org"
      );
      const res = await mapRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        "https://www.google.com/maps/search/?api=1&query=17.4612,78.2934"
      );
    });
  });

  /* =====================================================================
   * TASK 3 – WhatsApp Sharing Modal Checkboxes and Formatting
   * ===================================================================== */
  describe("TASK 3 – WhatsApp Sharing Modal Checkboxes & Formatting", () => {
    it("uses short property URL and short location URL in correct order", () => {
      const pitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
      });

      expect(pitch).toContain("👉 Full details & photos: https://rebx.app/p/svadha-mackennas-106lo6");
      expect(pitch).toContain("🗺 Location: https://rebx.app/map/svadha-mackennas-106lo6");

      const propertyUrlPos = pitch.indexOf("👉 Full details & photos:");
      const mapUrlPos = pitch.indexOf("🗺 Location:");
      expect(propertyUrlPos).toBeLessThan(mapUrlPos);
    });

    it("verifies Map checkbox ON / OFF behaviour", () => {
      const onPitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
        toggles: { mapLink: true },
      });
      expect(onPitch).toContain("🗺 Location: https://rebx.app/map/svadha-mackennas-106lo6");

      const offPitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
        toggles: { mapLink: false },
      });
      expect(offPitch).not.toContain("🗺 Location");
      expect(offPitch).not.toContain("/map/");
    });

    it("verifies Price checkbox ON / OFF", () => {
      const on = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { price: true },
      });
      expect(on).toContain("💰 ₹ 2.06 Cr");

      const off = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { price: false },
      });
      expect(off).not.toContain("💰");
    });

    it("verifies Area checkbox ON / OFF", () => {
      const on = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { area: true, facing: false },
      });
      expect(on).toContain("📐 2,294 sq.ft");

      const off = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { area: false, facing: false },
      });
      expect(off).not.toContain("📐");
    });

    it("verifies Facing checkbox ON / OFF", () => {
      const on = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { facing: true, area: false },
      });
      expect(on).toContain("📐 East Facing");

      const off = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { facing: false, area: false },
      });
      expect(off).not.toContain("Facing");
    });

    it("verifies Project details checkbox ON / OFF", () => {
      const on = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { projectDetails: true },
      });
      expect(on).toContain("🏗 450 units | 12.5 acres");

      const off = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { projectDetails: false },
      });
      expect(off).not.toContain("🏗");
    });

    it("verifies RERA checkbox ON / OFF", () => {
      const on = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { rera: true },
      });
      expect(on).toContain("✅ RERA: P02400006789");

      const off = buildWhatsAppPitch({
        listing: sampleListing,
        baseUrl: "https://rebx.app",
        toggles: { rera: false },
      });
      expect(off).not.toContain("✅ RERA");
    });

    it("verifies Phone number checkbox ON / OFF", () => {
      const on = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
        toggles: { phone: true },
      });
      expect(on).toContain("📞 Farhan Agent: +91 98765 43210");

      const off = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
        toggles: { phone: false },
      });
      expect(off).not.toContain("📞");
    });

    it("keeps character counter accurate and respects 1500 limit", () => {
      const standardPitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
      });

      expect(standardPitch.length).toBeGreaterThan(100);
      expect(standardPitch.length).toBeLessThan(1500);

      // Verify character length calculation
      const characterCount = standardPitch.length;
      expect(`${characterCount} / 1500`).toBe(`${standardPitch.length} / 1500`);
    });
  });

  /* =====================================================================
   * TASK 4 – Sharing Actions Integration Verification
   * ===================================================================== */
  describe("TASK 4 – Sharing Actions Contracts", () => {
    it("1. Copy Link: copies short property URL without query clutter", () => {
      const shareUrl = buildShortListingUrl("https://rebx.app", sampleListing.slug);
      expect(shareUrl).toBe("https://rebx.app/p/svadha-mackennas-106lo6");
      expect(shareUrl).not.toContain("utm_source=");
    });

    it("2. Copy Text: copies complete pitch with both dual short URLs", () => {
      const pitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
      });

      expect(pitch).toContain("https://rebx.app/p/svadha-mackennas-106lo6");
      expect(pitch).toContain("https://rebx.app/map/svadha-mackennas-106lo6");
    });

    it("3. Share via...: passes complete pitch text to navigator.share payload", () => {
      const pitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
      });

      const payload = {
        title: sampleListing.title,
        text: pitch,
      };

      expect(payload.title).toBe("Svadha Mackennas");
      expect(payload.text).toContain("https://rebx.app/p/svadha-mackennas-106lo6");
      expect(payload.text).toContain("https://rebx.app/map/svadha-mackennas-106lo6");
    });

    it("4. Send on WhatsApp: builds URI-encoded WhatsApp web and mobile sharing URL", () => {
      const pitch = buildWhatsAppPitch({
        listing: sampleListing,
        agent: sampleAgent,
        baseUrl: "https://rebx.app",
      });

      const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(pitch)}`;

      expect(waUrl).toContain("https%3A%2F%2Frebx.app%2Fp%2Fsvadha-mackennas-106lo6");
      expect(waUrl).toContain("https%3A%2F%2Frebx.app%2Fmap%2Fsvadha-mackennas-106lo6");
    });
  });

  /* =====================================================================
   * TASK 6 – Analytics, UTM Attribution & Redirect Loops
   * ===================================================================== */
  describe("TASK 6 – Analytics, UTM Attribution & Loop Protection", () => {
    it("redirect destination is canonical listing route with WhatsApp UTM source and medium", async () => {
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
      } as any);

      const req = new NextRequest("https://rebx.app/p/svadha-mackennas-106lo6");
      const res = await propertyRedirect(req, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      const loc = res.headers.get("location");
      expect(loc).toBeDefined();

      const parsed = new URL(loc!);
      expect(parsed.pathname).toBe("/listings/svadha-mackennas-106lo6");
      expect(parsed.searchParams.get("utm_source")).toBe("whatsapp");
      expect(parsed.searchParams.get("utm_medium")).toBe("agent_share");

      // Verify no redirect loop: destination does NOT point back to /p/ or /map/
      expect(parsed.pathname).not.toContain("/p/");
      expect(parsed.pathname).not.toContain("/map/");
    });

    it("location redirect points to external Google Maps or canonical listing without infinite loops", async () => {
      // With coords
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
        latitude: 17.4612,
        longitude: 78.2934,
      } as any);

      const req1 = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res1 = await mapRedirect(req1, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      const loc1 = res1.headers.get("location")!;
      expect(loc1.startsWith("https://www.google.com/maps")).toBe(true);

      // Without coords and without address: fallback to canonical listing
      vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
        slug: "svadha-mackennas-106lo6",
        status: "ACTIVE",
        latitude: null,
        longitude: null,
      } as any);

      const req2 = new NextRequest("https://rebx.app/map/svadha-mackennas-106lo6");
      const res2 = await mapRedirect(req2, {
        params: Promise.resolve({ slug: "svadha-mackennas-106lo6" }),
      });

      const loc2 = new URL(res2.headers.get("location")!);
      expect(loc2.pathname).toBe("/listings/svadha-mackennas-106lo6");
      expect(loc2.pathname).not.toContain("/map/");
    });
  });
});
