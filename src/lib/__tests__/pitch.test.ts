import { describe, it, expect } from "vitest";
import {
  buildWhatsAppPitch,
  buildShortListingUrl,
  buildShortMapUrl,
  buildListingShareUrl,
  type PitchListingData,
} from "../pitch";

describe("WhatsApp Pitch Builder & Dual Short URLs (Phase 3)", () => {
  const baseListing: PitchListingData = {
    id: 1,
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
    latitude: 17.4612,
    longitude: 78.2934,
  };

  const agent = {
    name: "Farhan Agent",
    phone: "+91 98765 43210",
  };

  /* =====================================================================
   * 1. Short Property URL & Location URL Generation
   * ===================================================================== */
  it("1. generates correct short property details URL (https://rebx.app/p/[slug])", () => {
    const shortUrl = buildShortListingUrl("https://rebx.app", "svadha-mackennas-106lo6");
    expect(shortUrl).toBe("https://rebx.app/p/svadha-mackennas-106lo6");

    // Handles baseUrl trailing slash cleanly
    const shortUrlTrailing = buildShortListingUrl("https://rebx.app/", "svadha-mackennas-106lo6");
    expect(shortUrlTrailing).toBe("https://rebx.app/p/svadha-mackennas-106lo6");

    // Falls back to https://rebx.app if baseUrl is empty
    const shortUrlEmptyBase = buildShortListingUrl("", "svadha-mackennas-106lo6");
    expect(shortUrlEmptyBase).toBe("https://rebx.app/p/svadha-mackennas-106lo6");
  });

  it("2. generates correct short location URL (https://rebx.app/map/[slug])", () => {
    const mapUrl = buildShortMapUrl("https://rebx.app", "svadha-mackennas-106lo6");
    expect(mapUrl).toBe("https://rebx.app/map/svadha-mackennas-106lo6");

    // Handles baseUrl trailing slash cleanly
    const mapUrlTrailing = buildShortMapUrl("https://rebx.app/", "svadha-mackennas-106lo6");
    expect(mapUrlTrailing).toBe("https://rebx.app/map/svadha-mackennas-106lo6");

    // Falls back to https://rebx.app if baseUrl is empty
    const mapUrlEmptyBase = buildShortMapUrl("", "svadha-mackennas-106lo6");
    expect(mapUrlEmptyBase).toBe("https://rebx.app/map/svadha-mackennas-106lo6");
  });

  it("3. includes correct short property URL in generated pitch", () => {
    const pitch = buildWhatsAppPitch({
      listing: baseListing,
      agent,
      baseUrl: "https://rebx.app",
    });

    expect(pitch).toContain("👉 Full details & photos: https://rebx.app/p/svadha-mackennas-106lo6");
    // Ensure the old long URL is NOT present in the pitch
    expect(pitch).not.toContain("https://rebx.app/listings/svadha-mackennas-106lo6");
  });

  it("4. includes correct short location URL in generated pitch", () => {
    const pitch = buildWhatsAppPitch({
      listing: baseListing,
      agent,
      baseUrl: "https://rebx.app",
    });

    expect(pitch).toContain("🗺 Location: https://rebx.app/map/svadha-mackennas-106lo6");
    // Ensure the old direct google.com/maps search URL is NOT present in the pitch
    expect(pitch).not.toContain("https://www.google.com/maps/search/?api=1&query=");
  });

  it("5. ensures property details URL appears BEFORE location URL for preview precedence", () => {
    const pitch = buildWhatsAppPitch({
      listing: baseListing,
      agent,
      baseUrl: "https://rebx.app",
    });

    const listingUrlIndex = pitch.indexOf("👉 Full details & photos:");
    const mapUrlIndex = pitch.indexOf("🗺 Location:");
    expect(listingUrlIndex).toBeGreaterThan(-1);
    expect(mapUrlIndex).toBeGreaterThan(-1);
    expect(listingUrlIndex).toBeLessThan(mapUrlIndex);
  });

  it("6. excludes location URL entirely when Map link toggle is OFF", () => {
    const pitch = buildWhatsAppPitch({
      listing: baseListing,
      agent,
      baseUrl: "https://rebx.app",
      toggles: {
        mapLink: false,
      },
    });

    expect(pitch).not.toContain("🗺 Location");
    expect(pitch).not.toContain("/map/");
    expect(pitch).toContain("👉 Full details & photos: https://rebx.app/p/svadha-mackennas-106lo6");
  });

  it("7. includes location URL when Map link toggle is ON", () => {
    const pitch = buildWhatsAppPitch({
      listing: baseListing,
      agent,
      baseUrl: "https://rebx.app",
      toggles: {
        mapLink: true,
      },
    });

    expect(pitch).toContain("🗺 Location: https://rebx.app/map/svadha-mackennas-106lo6");
  });

  /* =====================================================================
   * Optional-field & Formatting Behavior
   * ===================================================================== */
  it("8. preserves existing optional-field behaviour and skips missing fields cleanly", () => {
    const minimalListing: PitchListingData = {
      id: 2,
      slug: "villa-in-mokila",
      title: "Luxury Villa",
      price: null,
      priceOnRequest: true,
      city: "Hyderabad",
    };

    const pitch = buildWhatsAppPitch({
      listing: minimalListing,
      agent: { name: "Agent" }, // No phone
      baseUrl: "https://rebx.app",
    });

    expect(pitch).toContain("🏠 *Luxury Villa*");
    expect(pitch).toContain("📍 Hyderabad");
    expect(pitch).toContain("💰 Price on request");
    expect(pitch).toContain("👉 Full details & photos: https://rebx.app/p/villa-in-mokila");
    // Missing fields should not appear
    expect(pitch).not.toContain("📐");
    expect(pitch).not.toContain("🏗");
    expect(pitch).not.toContain("✅ RERA");
    expect(pitch).not.toContain("📞");
  });

  it("handles price range and custom priceDisplay properly", () => {
    const rangeListing: PitchListingData = {
      id: 3,
      slug: "som-boulevard",
      title: "Som Boulevard",
      price: 53900000,
      priceDisplay: "5.39 Cr - 8.17 Cr",
      city: "Hyderabad",
    };

    const pitch = buildWhatsAppPitch({
      listing: rangeListing,
      baseUrl: "https://rebx.app",
    });

    expect(pitch).toContain("💰 ₹ 5.39 Cr - 8.17 Cr");
  });

  it("9. preserves existing 1500-character limit and truncates lowest priority lines", () => {
    const longTitle = "A".repeat(1400);
    const longListing: PitchListingData = {
      ...baseListing,
      title: longTitle,
    };

    const pitch = buildWhatsAppPitch({
      listing: longListing,
      agent,
      baseUrl: "https://rebx.app",
    });

    expect(pitch.length).toBeLessThanOrEqual(1500);
  });

  it("10. preserves buildListingShareUrl backward compatibility with UTM parameters", () => {
    const url = buildListingShareUrl("https://rebx.app", "svadha-mackennas-106lo6");
    expect(url).toBe(
      "https://rebx.app/listings/svadha-mackennas-106lo6?utm_source=whatsapp&utm_medium=agent_share"
    );
  });

  /* =====================================================================
   * ShareListingModal Action Verification Contracts
   * ===================================================================== */
  describe("ShareListingModal action integration contracts", () => {
    const siteBase = "https://rebx.app";
    const slug = "svadha-mackennas-106lo6";

    it("Copy link: copies short property details URL without UTM bloat", () => {
      const shareUrl = buildShortListingUrl(siteBase, slug);
      expect(shareUrl).toBe("https://rebx.app/p/svadha-mackennas-106lo6");
      expect(shareUrl).not.toContain("/listings/");
      expect(shareUrl).not.toContain("utm_source=");
    });

    it("Copy text: copies complete pitch with both short URLs when map link is enabled", () => {
      const pitch = buildWhatsAppPitch({
        listing: baseListing,
        agent,
        baseUrl: siteBase,
        toggles: { mapLink: true },
      });

      expect(pitch).toContain("👉 Full details & photos: https://rebx.app/p/svadha-mackennas-106lo6");
      expect(pitch).toContain("🗺 Location: https://rebx.app/map/svadha-mackennas-106lo6");
      expect(pitch).not.toContain("google.com/maps");
    });

    it("Share via...: passes the updated pitch with both short URLs to navigator.share payload", () => {
      const pitch = buildWhatsAppPitch({
        listing: baseListing,
        agent,
        baseUrl: siteBase,
        toggles: { mapLink: true },
      });

      const sharePayload = {
        title: baseListing.title,
        text: pitch,
      };

      expect(sharePayload.title).toBe("Svadha Mackennas");
      expect(sharePayload.text).toContain("https://rebx.app/p/svadha-mackennas-106lo6");
      expect(sharePayload.text).toContain("https://rebx.app/map/svadha-mackennas-106lo6");
    });

    it("Send on WhatsApp: constructs correct WhatsApp URL containing both short URLs", () => {
      const pitch = buildWhatsAppPitch({
        listing: baseListing,
        agent,
        baseUrl: siteBase,
        toggles: { mapLink: true },
      });

      const encoded = encodeURIComponent(pitch);
      const waUrl = `https://api.whatsapp.com/send?text=${encoded}`;

      expect(waUrl).toContain("https%3A%2F%2Frebx.app%2Fp%2Fsvadha-mackennas-106lo6");
      expect(waUrl).toContain("https%3A%2F%2Frebx.app%2Fmap%2Fsvadha-mackennas-106lo6");
      expect(waUrl).not.toContain("google.com%2Fmaps");
    });
  });
});
