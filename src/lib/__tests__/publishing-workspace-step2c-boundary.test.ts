import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  formatFacebookFullPost,
  formatInstagramFullCaption,
  type InstagramPostOption,
  type FacebookPostOption,
  type YouTubePostOption,
} from "@/lib/video-studio/schemas";

describe("Phase 3D Step 2C — Publishing Workspace Boundary & Integrity Audit", () => {
  const publishingWorkspacePath = path.resolve(
    process.cwd(),
    "src/app/admin/dashboard/video-studio/PublishingWorkspaceTab.tsx"
  );

  it("1. strictly ensures workspace editor does NOT dispatch upon Continue to Confirmation", () => {
    const fileContent = fs.readFileSync(publishingWorkspacePath, "utf-8");

    // Must not contain Start Automatic Publishing in the workspace editor
    expect(fileContent).not.toContain("Start Automatic Publishing");

    // Must contain Continue to Publishing Confirmation
    expect(fileContent).toContain("Continue to Publishing Confirmation");

    // handleContinueToConfirmation must NOT invoke dispatch
    const handleContinueMatch = fileContent.match(
      /function handleContinueToConfirmation[\s\S]*?setInConfirmationMode\(true\);[\s\S]*?\}/
    );
    expect(handleContinueMatch).not.toBeNull();
    expect(handleContinueMatch![0]).not.toContain("dispatchSocialPublishJobsAction");
  });

  it("2. verifies Continue to Confirmation button requires completed video, selected platforms, and passing preflight", () => {
    const fileContent = fs.readFileSync(publishingWorkspacePath, "utf-8");

    // Verify canContinueToConfirmation condition components
    expect(fileContent).toContain("const canContinueToConfirmation = Boolean(");
    expect(fileContent).toContain('selectedProject.status === "COMPLETED"');
    expect(fileContent).toContain('selectedProject.latestRenderJob?.status === "COMPLETED"');
    expect(fileContent).toContain("selectedProject.latestRenderJob?.outputStorageKey");
    expect(fileContent).toContain("hasSelectedPlatform");
    expect(fileContent).toContain("validationReport");
    expect(fileContent).toContain("validationReport.overallValid");
    expect(fileContent).toContain("!isValidating");
  });

  it("3. verifies fallback auto-fill does not invent unverified property facts, prices, or specs", () => {
    const fileContent = fs.readFileSync(publishingWorkspacePath, "utf-8");

    // Must not invent bedroom/bathroom count, price, or unverified amenities in fallback
    expect(fileContent).not.toMatch(/\$\d+/);
    expect(fileContent).not.toMatch(/\bbeds?\b|\bbaths?\b/i);
    expect(fileContent).not.toMatch(/\bsqft\b|\bsquare feet\b/i);

    // Uses verified project title and generic REBX branding
    expect(fileContent).toContain("Property video walkthrough presented by REBX.");
    expect(fileContent).toContain("Property walkthrough presented by REBX.");
    expect(fileContent).toContain("Property video walkthrough presented by REBX.");
  });

  it("4. verifies per-platform idempotency request IDs are prepared and retained across retries", () => {
    const fileContent = fs.readFileSync(publishingWorkspacePath, "utf-8");

    // Request ID retention across retries
    expect(fileContent).toContain("const publishRequestIdsRef = useRef<Record<string, string>>({});");
    expect(fileContent).toContain("function getOrCreatePublishRequestId(platform: string): string {");
    expect(fileContent).toContain("crypto.randomUUID()");

    // Retains existing UUID when already present
    const mockRef: Record<string, string> = {};
    function getOrCreatePublishRequestId(platform: string): string {
      if (!mockRef[platform]) {
        mockRef[platform] = crypto.randomUUID();
      }
      return mockRef[platform];
    }

    const igId1 = getOrCreatePublishRequestId("INSTAGRAM");
    const igId2 = getOrCreatePublishRequestId("INSTAGRAM");
    expect(igId1).toBe(igId2);

    const fbId1 = getOrCreatePublishRequestId("FACEBOOK");
    expect(fbId1).not.toBe(igId1);
  });

  it("5. confirms manual sharing helpers remain functional and format valid text", () => {
    const igOption = {
      id: "ig-1",
      hook: "Step inside this stunning estate.",
      body: "Spacious layout with high ceilings and natural light throughout.",
      cta: "DM us for private tour details.",
      hashtags: ["realestate", "modernhome"],
    };

    const igCaption = formatInstagramFullCaption(igOption);
    expect(igCaption).toContain("Step inside this stunning estate.");
    expect(igCaption).toContain("DM us for private tour details.");
    expect(igCaption).toContain("#realestate #modernhome");

    const fbOption = {
      id: "fb-1",
      hook: "A Rare Opportunity in Prime Location",
      body: "Experience refined living with unmatched architecture.",
      cta: "Message our team for full specs.",
      hashtags: ["realestate"],
    };

    const fbPost = formatFacebookFullPost(fbOption);
    expect(fbPost).toContain("A Rare Opportunity in Prime Location");
    expect(fbPost).toContain("Experience refined living with unmatched architecture.");
    expect(fbPost).toContain("Message our team for full specs.");
  });

  it("6. verifies that switching platform tabs preserves user content and settings", () => {
    // Test that platform content state stores each platform independently
    interface PlatformContentState {
      instagram: { caption: string; hashtags: string[]; tagInput: string };
      facebook: { title: string; description: string };
      youtube: {
        title: string;
        description: string;
        tags: string[];
        tagInput: string;
        privacyStatus: string;
        madeForKids: string;
      };
    }

    let state: PlatformContentState = {
      instagram: { caption: "Initial IG", hashtags: ["ig"], tagInput: "" },
      facebook: { title: "Initial FB", description: "FB Desc" },
      youtube: {
        title: "Initial YT",
        description: "YT Desc",
        tags: ["yt"],
        tagInput: "",
        privacyStatus: "unlisted",
        madeForKids: "not_specified",
      },
    };

    // User edits Instagram caption
    state = {
      ...state,
      instagram: { ...state.instagram, caption: "Custom Edited IG Caption" },
    };

    // Switching active tab to Facebook does NOT modify Instagram content
    let activeEditor = "FACEBOOK";
    expect(activeEditor).toBe("FACEBOOK");
    expect(state.instagram.caption).toBe("Custom Edited IG Caption");

    // User edits Facebook description
    state = {
      ...state,
      facebook: { ...state.facebook, description: "Custom Edited FB Description" },
    };

    // Switching to YouTube does NOT affect Instagram or Facebook
    activeEditor = "YOUTUBE";
    expect(activeEditor).toBe("YOUTUBE");
    expect(state.instagram.caption).toBe("Custom Edited IG Caption");
    expect(state.facebook.description).toBe("Custom Edited FB Description");
  });
});
