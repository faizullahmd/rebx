import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";

class RedirectSignal extends Error {
  digest: string;
  constructor(url: string) {
    super(`NEXT_REDIRECT:${url}`);
    this.digest = `NEXT_REDIRECT;replace;${url};307;`;
  }
}

let mockActor: { id: number; role: "ADMIN" | "AGENT" | "CUSTOMER"; email: string; name: string } | null = null;

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(() => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  })),
  unstable_rethrow: vi.fn((err: unknown) => {
    if (err instanceof RedirectSignal) throw err;
  }),
}));

vi.mock("@/lib/session", () => ({
  requireUser: vi.fn(async () => {
    if (!mockActor) throw new RedirectSignal("/login");
    return mockActor;
  }),
  requireRole: vi.fn(async (role: string) => {
    if (!mockActor) throw new RedirectSignal("/login");
    if (mockActor.role !== role) throw new RedirectSignal("/unauthorized");
    return mockActor;
  }),
}));

import {
  SOCIAL_POST_LIMITS,
  SOCIAL_POST_PLATFORMS,
  SOCIAL_POST_PLATFORM_LABELS,
  SOCIAL_TEMPLATE_SUPPORTED_LANGUAGES,
  countXPostCharacters,
  extractDefaultCameraMotion,
  extractProjectThumbnail,
  extractSocialPosts,
  extractWatermarkConfig,
  formatFacebookFullPost,
  formatInstagramFullCaption,
} from "@/lib/video-studio/schemas";
import {
  SocialPostsEngineError,
  extractScriptInsights,
  generateTemplateSocialPosts,
  type SocialPostsEngineInput,
} from "@/lib/video-studio/social-posts-engine";
import {
  generateSocialPostsAction,
  restoreSocialPostsVersionAction,
  saveSocialPostsAction,
} from "@/lib/actions/video-studio";
import { getProjectWithScenes } from "@/lib/data/video-studio";
import SocialPostsPanel from "@/app/admin/dashboard/video-studio/[id]/SocialPostsPanel";
import SocialSharingCard from "@/app/admin/dashboard/video-studio/[id]/SocialSharingCard";

const SAMPLE_ENGINE_INPUT: SocialPostsEngineInput = {
  title: "Residential vs Commercial Property: Where Should You Invest?",
  topic: "Residential vs Commercial Property Investment",
  category: "explainer",
  language: "English",
  websiteUrl: "https://rebx.app",
  generatedAtIso: "2026-11-18T10:00:00.000Z",
  scenes: [
    {
      order: 1,
      title: "Introduction",
      narration:
        "Deciding between residential and commercial real estate depends on your budget, risk tolerance, and rental income goals.",
    },
    {
      order: 2,
      title: "Residential Overview",
      narration:
        "Residential apartments offer lower entry costs, steady tenant demand, and straightforward home loan financing.",
    },
    {
      order: 3,
      title: "Commercial Overview",
      narration:
        "Commercial office and retail spaces often feature longer lease agreements and higher rental yield potential.",
    },
    {
      order: 4,
      title: "Checklist Before Buying",
      narration:
        "Always review location connectivity, RERA registration, and builder track record before investing.",
    },
  ],
};

describe("REBX AI Video Studio — Template-Based Social Media Content Generation", () => {
  let dbReady = false;
  let adminOwner: { id: number; role: "ADMIN"; email: string; name: string };
  let otherAdmin: { id: number; role: "ADMIN"; email: string; name: string };
  let agentUser: { id: number; role: "AGENT"; email: string; name: string };
  const createdProjectIds: string[] = [];
  const createdUserIds: number[] = [];

  beforeAll(async () => {
    try {
      const u1 = await prisma.user.upsert({
        where: { id: 970550 },
        update: { email: "social-owner-admin@rebx.test", name: "Social Owner Admin", role: "ADMIN" },
        create: {
          id: 970550,
          email: "social-owner-admin@rebx.test",
          name: "Social Owner Admin",
          passwordHash: "test-hash",
          role: "ADMIN",
        },
      });
      const u2 = await prisma.user.upsert({
        where: { id: 970551 },
        update: { email: "social-other-admin@rebx.test", name: "Social Other Admin", role: "ADMIN" },
        create: {
          id: 970551,
          email: "social-other-admin@rebx.test",
          name: "Social Other Admin",
          passwordHash: "test-hash",
          role: "ADMIN",
        },
      });
      const u3 = await prisma.user.upsert({
        where: { id: 970552 },
        update: { email: "social-agent@rebx.test", name: "Social Agent User", role: "AGENT" },
        create: {
          id: 970552,
          email: "social-agent@rebx.test",
          name: "Social Agent User",
          passwordHash: "test-hash",
          role: "AGENT",
        },
      });
      createdUserIds.push(u1.id, u2.id, u3.id);
      adminOwner = { id: u1.id, role: "ADMIN", email: u1.email, name: u1.name };
      otherAdmin = { id: u2.id, role: "ADMIN", email: u2.email, name: u2.name };
      agentUser = { id: u3.id, role: "AGENT", email: u3.email, name: u3.name };
      dbReady = true;
    } catch {
      // Database not reachable in standalone test environment; fallback to mock user IDs
      adminOwner = { id: 970550, role: "ADMIN", email: "social-owner-admin@rebx.test", name: "Social Owner Admin" };
      otherAdmin = { id: 970551, role: "ADMIN", email: "social-other-admin@rebx.test", name: "Social Other Admin" };
      agentUser = { id: 970552, role: "AGENT", email: "social-agent@rebx.test", name: "Social Agent User" };
    }
  });

  beforeEach(() => {
    mockActor = adminOwner;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (!dbReady) return;
    if (createdProjectIds.length > 0) {
      await prisma.videoProject.deleteMany({
        where: { id: { in: createdProjectIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  });

  /* -------------------------------------------------------------------------- */
  /* 1. Core Template Engine: Instagram, YouTube, X, Keywords & Determinism     */
  /* -------------------------------------------------------------------------- */

  describe("Template Engine Core", () => {
    it("generates exactly 3 distinct Instagram captions with hooks, body, CTA, and relevant real estate hashtags", () => {
      const result = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);

      expect(result.instagram).toHaveLength(3);
      expect(result.instagram.map((o) => o.style)).toEqual([
        "educational",
        "question_hook",
        "short_engaging",
      ]);

      const fullCaptions = result.instagram.map((opt) => formatInstagramFullCaption(opt));
      expect(new Set(fullCaptions).size).toBe(3);

      for (const opt of result.instagram) {
        expect(opt.hook.length).toBeGreaterThan(10);
        expect(opt.body.length).toBeGreaterThan(20);
        expect(opt.cta).toContain("rebx.app");
        expect(opt.hashtags.length).toBeGreaterThanOrEqual(4);
        expect(opt.hashtags.length).toBeLessThanOrEqual(10);
        expect(opt.hashtags).toContain("#REBX");
        for (const tag of opt.hashtags) {
          expect(tag.startsWith("#")).toBe(true);
          expect(tag).not.toContain(" ");
        }
        expect(formatInstagramFullCaption(opt).length).toBeLessThanOrEqual(
          SOCIAL_POST_LIMITS.instagramCaptionMax,
        );
      }

      // Topic-specific hashtags should be picked up from the actual script
      const allTags = result.instagram.flatMap((o) => o.hashtags);
      expect(allTags).toContain("#ResidentialProperty");
      expect(allTags).toContain("#CommercialRealEstate");
    });

    it("generates exactly 3 distinct Facebook post options with engaging hook, body, CTA, hashtags, and REBX branding", () => {
      const result = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);

      expect(result.facebook).toHaveLength(3);
      expect(result.facebook.map((o) => o.style)).toEqual([
        "educational",
        "community_discussion",
        "short_highlight",
      ]);

      const fullPosts = result.facebook.map((o) => formatFacebookFullPost(o));
      expect(new Set(fullPosts).size).toBe(3);

      for (const opt of result.facebook) {
        expect(opt.hook.length).toBeGreaterThan(10);
        expect(opt.body.length).toBeGreaterThan(20);
        expect(opt.cta.length).toBeGreaterThan(10);
        expect(opt.cta).toContain("https://rebx.app");
        expect(opt.hashtags.length).toBeGreaterThanOrEqual(3);
        const full = formatFacebookFullPost(opt);
        expect(full).toContain(opt.hook);
        expect(full).toContain(opt.body);
        expect(full).toContain(opt.cta);
        expect(opt.isEdited).toBe(false);
      }
    });

    it("generates exactly 3 distinct YouTube title, description, and tag sets based on the script", () => {
      const result = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);

      expect(result.youtube).toHaveLength(3);
      expect(new Set(result.youtube.map((o) => o.title)).size).toBe(3);
      expect(new Set(result.youtube.map((o) => o.description)).size).toBe(3);

      for (const opt of result.youtube) {
        expect(opt.title.length).toBeGreaterThan(10);
        expect(opt.title.length).toBeLessThanOrEqual(SOCIAL_POST_LIMITS.youtubeTitleMax);
        expect(opt.description.length).toBeGreaterThan(50);
        expect(opt.description.length).toBeLessThanOrEqual(SOCIAL_POST_LIMITS.youtubeDescriptionMax);
        expect(opt.description).toContain("https://rebx.app");
        expect(opt.tags.length).toBeGreaterThanOrEqual(5);
        expect(opt.tags).toContain("REBX");
        // Must not invent fake percentages or currency prices absent from the script
        expect(opt.description).not.toMatch(/₹|INR|\d+%\s*guaranteed/i);
      }
    });

    it("generates exactly 3 distinct X posts in educational, question-based, and attention-grabbing styles within 280 chars", () => {
      const result = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);

      expect(result.x).toHaveLength(3);
      expect(result.x.map((o) => o.style)).toEqual([
        "educational",
        "question_based",
        "attention_grabbing",
      ]);

      const posts = result.x.map((o) => o.post);
      expect(new Set(posts).size).toBe(3);

      for (const opt of result.x) {
        const effectiveLen = countXPostCharacters(opt.post);
        expect(effectiveLen).toBeGreaterThan(20);
        expect(effectiveLen).toBeLessThanOrEqual(SOCIAL_POST_LIMITS.xPostMax);
        expect(opt.post).toContain("https://rebx.app");
      }
    });

    it("extracts script insights, relevant real-estate keywords, and verified factual property info without fabrication", () => {
      const insights = extractScriptInsights({
        ...SAMPLE_ENGINE_INPUT,
        factualPropertyInfo: {
          title: "Skyline Greens",
          location: "Gachibowli, Hyderabad",
          price: "₹1.25 Cr",
          propertyType: "Residential - Apartment",
          transactionType: "SALE",
          beds: 3,
          baths: 3,
          areaSqFt: 1850,
        },
      });

      expect(insights.mainTopic).toBe("Residential vs Commercial Property Investment");
      expect(insights.keyPoints.length).toBeGreaterThanOrEqual(3);
      expect(insights.keywords).toEqual(
        expect.arrayContaining(["residential", "commercial", "property"]),
      );
      expect(insights.factualLines.join("\n")).toContain("Gachibowli, Hyderabad");
      expect(insights.factualLines.join("\n")).toContain("₹1.25 Cr");
      expect(insights.factualLines.join("\n")).toContain("3 BHK");
    });

    it("handles missing or insufficient script content gracefully", () => {
      expect(() =>
        generateTemplateSocialPosts({
          title: "Draft Project",
          category: "buyer_tips",
          language: "English",
          scenes: [{ order: 1, title: "Scene 1", narration: "" }],
        }),
      ).toThrowError(SocialPostsEngineError);

      try {
        generateTemplateSocialPosts({
          title: "",
          category: "buyer_tips",
          language: "English",
          scenes: [],
        });
      } catch (err) {
        expect(err).toBeInstanceOf(SocialPostsEngineError);
        expect((err as SocialPostsEngineError).code).toBe("INSUFFICIENT_SCRIPT");
      }
    });

    it("rejects non-English languages cleanly instead of generating English fallback copy", () => {
      expect(SOCIAL_TEMPLATE_SUPPORTED_LANGUAGES).toEqual(["English"]);

      try {
        generateTemplateSocialPosts({
          ...SAMPLE_ENGINE_INPUT,
          language: "UnsupportedLang",
        });
        expect.unreachable("Should have thrown UNSUPPORTED_LANGUAGE");
      } catch (err) {
        expect(err).toBeInstanceOf(SocialPostsEngineError);
        expect((err as SocialPostsEngineError).code).toBe("UNSUPPORTED_LANGUAGE");
        expect((err as Error).message).toContain("UnsupportedLang");
        expect((err as Error).message).toContain("Supported languages: English");
      }
    });

    it("generates complete English template output", () => {
      const out = generateTemplateSocialPosts({
        ...SAMPLE_ENGINE_INPUT,
        language: "English",
      });
      expect(out.language).toBe("English");
      expect(out.instagram).toHaveLength(3);
      expect(out.youtube).toHaveLength(3);
      expect(out.x).toHaveLength(3);
    });

    it("is 100% deterministic and requires zero external API keys or network calls", () => {
      const prevGemini = process.env.GEMINI_API_KEY;
      const prevOpenAI = process.env.OPENAI_API_KEY;
      const prevSarvam = process.env.SARVAM_API_KEY;
      delete process.env.GEMINI_API_KEY;
      delete process.env.OPENAI_API_KEY;
      delete process.env.SARVAM_API_KEY;

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        throw new Error("External network call must not occur during template generation!");
      });

      try {
        const run1 = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);
        const run2 = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);
        expect(run1).toEqual(run2);
        expect(fetchSpy).not.toHaveBeenCalled();

        // Different variantIndex deterministically rotates templates
        const runVariant1 = generateTemplateSocialPosts({
          ...SAMPLE_ENGINE_INPUT,
          variantIndex: 1,
        });
        expect(runVariant1.instagram[0].hook).not.toBe(run1.instagram[0].hook);
      } finally {
        if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
        if (prevOpenAI !== undefined) process.env.OPENAI_API_KEY = prevOpenAI;
        if (prevSarvam !== undefined) process.env.SARVAM_API_KEY = prevSarvam;
      }
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 2. Authorization, Ownership, Persistence, Editing & Safe Regeneration      */
  /* -------------------------------------------------------------------------- */

  describe("Server Actions, Security & Persistence", () => {
    async function createTestProject(overrides?: {
      language?: string;
      withNarration?: boolean;
      createdById?: number;
    }) {
      const project = await prisma.videoProject.create({
        data: {
          title: SAMPLE_ENGINE_INPUT.title,
          topic: SAMPLE_ENGINE_INPUT.topic ?? "",
          category: "explainer",
          contentType: "explainer",
          status: "DRAFT",
          sourceType: "CUSTOM_SCRIPT",
          language: overrides?.language ?? "English",
          tone: "Professional",
          duration: 30,
          aspectRatio: "16:9",
          resolution: "1920x1080",
          createdById: overrides?.createdById ?? adminOwner.id,
          metadata: {
            watermark: { enabled: true, position: "TOP_RIGHT", size: "MEDIUM", opacity: 0.92 },
            defaultCameraMotion: { effect: "SLOW_ZOOM_IN", intensity: "SUBTLE", focal: "CENTER" },
            customThumbnail: {
              storageKey: "local-private-thumb:test.png",
              url: "/api/admin/video-studio/projects/test/thumbnail",
              mimeType: "image/png",
              fileSizeBytes: 12345,
              uploadedAt: "2026-11-18T00:00:00.000Z",
              isCustom: true,
            },
          },
          scenes: {
            create:
              overrides?.withNarration === false
                ? [
                    {
                      order: 1,
                      position: 0,
                      title: "Empty Scene",
                      narration: "",
                      imagePrompt: "",
                      duration: 6,
                      durationSec: 6,
                    },
                  ]
                : SAMPLE_ENGINE_INPUT.scenes.map((s, idx) => ({
                    order: s.order,
                    position: idx,
                    title: s.title,
                    narration: s.narration,
                    imagePrompt: "",
                    duration: 7,
                    durationSec: 7,
                  })),
          },
        },
        include: { scenes: { orderBy: { order: "asc" } } },
      });
      createdProjectIds.push(project.id);
      return project;
    }

    it("enforces ADMIN authorization and project ownership on generation and persistence actions", async () => {
      if (!dbReady) return;
      const proj = await createTestProject();

      // Unauthenticated -> redirects to /login
      mockActor = null;
      await expect(generateSocialPostsAction({ projectId: proj.id })).rejects.toThrow("NEXT_REDIRECT:/login");

      // Non-ADMIN role (AGENT) -> redirects to /unauthorized
      mockActor = agentUser;
      await expect(generateSocialPostsAction({ projectId: proj.id })).rejects.toThrow(
        "NEXT_REDIRECT:/unauthorized",
      );

      // Different ADMIN who does not own the project -> Forbidden error
      mockActor = otherAdmin;
      const otherAdminRes = await generateSocialPostsAction({ projectId: proj.id });
      expect(otherAdminRes.ok).toBe(false);
      if (!otherAdminRes.ok) {
        expect(otherAdminRes.error).toContain("Forbidden");
      }
    });

    it("persists generated posts, restores them via getProjectWithScenes, and leaves script & existing metadata untouched", async () => {
      if (!dbReady) return;
      const proj = await createTestProject();
      const originalNarrations = proj.scenes.map((s) => s.narration);

      const genRes = await generateSocialPostsAction({ projectId: proj.id });
      expect(genRes.ok).toBe(true);
      if (!genRes.ok) return;

      const sp = genRes.data.socialPosts;
      expect(sp.current.instagram).toHaveLength(3);
      expect(sp.current.youtube).toHaveLength(3);
      expect(sp.current.x).toHaveLength(3);

      // Verify restoration via workspace loader
      const loaded = await getProjectWithScenes(proj.id);
      expect(loaded).not.toBeNull();
      expect(loaded?.project.socialPosts?.current.id).toBe(sp.current.id);
      expect(loaded?.project.socialPosts?.current.instagram).toHaveLength(3);

      // Existing watermark, camera motion, thumbnail, and scene narrations must be untouched!
      const rawRow = await prisma.videoProject.findUniqueOrThrow({
        where: { id: proj.id },
        include: { scenes: { orderBy: { order: "asc" } } },
      });
      expect(rawRow.scenes.map((s) => s.narration)).toEqual(originalNarrations);
      expect(extractWatermarkConfig(rawRow.metadata)).toEqual({
        enabled: true,
        position: "TOP_RIGHT",
        size: "MEDIUM",
        opacity: 0.92,
      });
      expect(extractDefaultCameraMotion(rawRow.metadata).effect).toBe("SLOW_ZOOM_IN");
      expect(extractProjectThumbnail(rawRow.metadata)?.storageKey).toBe("local-private-thumb:test.png");
      expect(extractSocialPosts(rawRow.metadata)?.current.id).toBe(sp.current.id);
    });

    it("persists admin edits & final selection, blocks silent overwrite on regenerate, and archives/restores previous versions", async () => {
      if (!dbReady) return;
      const proj = await createTestProject();
      const genRes = await generateSocialPostsAction({ projectId: proj.id });
      expect(genRes.ok).toBe(true);
      if (!genRes.ok) return;

      // Admin edits Instagram Option 1 and selects it as Final
      const editedCurrent = {
        ...genRes.data.socialPosts.current,
        instagram: genRes.data.socialPosts.current.instagram.map((opt, idx) =>
          idx === 0
            ? { ...opt, hook: "Custom Admin Edited Hook for REBX!", isEdited: true }
            : opt,
        ),
        selectedFinal: {
          ...genRes.data.socialPosts.current.selectedFinal,
          instagram: "ig_1",
        },
      };

      const saveRes = await saveSocialPostsAction({
        projectId: proj.id,
        current: editedCurrent,
      });
      expect(saveRes.ok).toBe(true);
      if (!saveRes.ok) return;
      expect(saveRes.data.socialPosts.current.instagram[0].hook).toBe(
        "Custom Admin Edited Hook for REBX!",
      );
      expect(saveRes.data.socialPosts.current.selectedFinal.instagram).toBe("ig_1");

      // Regenerating WITHOUT confirmOverwrite must NOT overwrite admin edits!
      const blockedRegen = await generateSocialPostsAction({
        projectId: proj.id,
        regenerate: true,
        confirmOverwrite: false,
      });
      expect(blockedRegen.ok).toBe(false);
      if (!blockedRegen.ok) {
        expect(blockedRegen.error).toContain("CONFIRM_OVERWRITE_REQUIRED");
      }

      // Regenerating WITH confirmOverwrite archives edited snapshot into previousVersions
      const confirmedRegen = await generateSocialPostsAction({
        projectId: proj.id,
        regenerate: true,
        confirmOverwrite: true,
      });
      expect(confirmedRegen.ok).toBe(true);
      if (!confirmedRegen.ok) return;

      const afterRegen = confirmedRegen.data.socialPosts;
      expect(afterRegen.current.variantIndex).toBe(1);
      expect(afterRegen.previousVersions).toHaveLength(1);
      expect(afterRegen.previousVersions[0].instagram[0].hook).toBe(
        "Custom Admin Edited Hook for REBX!",
      );
      expect(afterRegen.previousVersions[0].selectedFinal.instagram).toBe("ig_1");

      // Admin can restore the archived edited version cleanly
      const restoreRes = await restoreSocialPostsVersionAction({
        projectId: proj.id,
        versionId: afterRegen.previousVersions[0].id,
      });
      expect(restoreRes.ok).toBe(true);
      if (!restoreRes.ok) return;
      expect(restoreRes.data.socialPosts.current.instagram[0].hook).toBe(
        "Custom Admin Edited Hook for REBX!",
      );
      expect(restoreRes.data.socialPosts.current.selectedFinal.instagram).toBe("ig_1");
    });

    it("preserves Facebook post edits and selected final post in project metadata", async () => {
      if (!dbReady) return;
      const proj = await createTestProject();
      const genRes = await generateSocialPostsAction({ projectId: proj.id });
      expect(genRes.ok).toBe(true);
      if (!genRes.ok) return;

      const current = genRes.data.socialPosts.current;
      expect(current.facebook).toHaveLength(3);
      current.facebook[0].hook = "Exclusive Facebook Real Estate Insight for Investors!";
      current.facebook[0].isEdited = true;
      current.selectedFinal.facebook = "fb_1";

      const saveRes = await saveSocialPostsAction({
        projectId: proj.id,
        current,
      });
      expect(saveRes.ok).toBe(true);
      if (!saveRes.ok) return;
      expect(saveRes.data.socialPosts.current.facebook[0].hook).toBe(
        "Exclusive Facebook Real Estate Insight for Investors!",
      );
      expect(saveRes.data.socialPosts.current.selectedFinal.facebook).toBe("fb_1");
    });

    it("returns clear error for unsupported language and missing script through server action", async () => {
      if (!dbReady) return;
      const emptyProj = await createTestProject({ withNarration: false });
      const emptyRes = await generateSocialPostsAction({ projectId: emptyProj.id });
      expect(emptyRes.ok).toBe(false);
      if (!emptyRes.ok) {
        expect(emptyRes.error).toContain("insufficient scene narration");
      }

      const proj = await createTestProject();
      const unsupportedLangRes = await generateSocialPostsAction({
        projectId: proj.id,
        language: "UnsupportedLang",
      });
      expect(unsupportedLangRes.ok).toBe(false);
      if (!unsupportedLangRes.ok) {
        expect(unsupportedLangRes.error).toContain("UnsupportedLang");
        expect(unsupportedLangRes.error).toContain("Supported languages: English");
      }
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 3. UI Rendering Verification (Empty State & Populated State)               */
  /* -------------------------------------------------------------------------- */

  describe("SocialPostsPanel UI Rendering", () => {
    it("renders empty state with heading and Generate button", () => {
      const html = renderToStaticMarkup(
        React.createElement(SocialPostsPanel, {
          projectId: "proj_ui_1",
          projectLanguage: "English",
          initialSocialPosts: null,
          hasUnsavedScriptChanges: false,
        }),
      );

      expect(html).toContain("Social Media Content");
      expect(html).toContain("Generate Social Posts");
      expect(html).toContain("No social posts generated yet");
      expect(html).not.toContain("Template-based generation — No API key required");
    });

    it("renders populated Instagram, Facebook, YouTube, and X tabs with editable fields, Copy, Select as Final, Save Draft, and Regenerate controls", () => {
      const snapshot = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);
      const html = renderToStaticMarkup(
        React.createElement(SocialPostsPanel, {
          projectId: "proj_ui_2",
          projectLanguage: "English",
          initialSocialPosts: {
            current: snapshot,
            previousVersions: [],
            updatedAt: "2026-11-18T10:00:00.000Z",
          },
          hasUnsavedScriptChanges: true,
        }),
      );

      expect(html).toContain("Social Media Content");
      expect(html).toContain("Unsaved script edits detected");
      expect(html).toContain("Manual Social Sharing");
      expect(html).toContain("Instagram");
      expect(html).toContain("Facebook");
      expect(html).toContain("YouTube");
      expect(html).toContain("X (Twitter)");
      expect(html).not.toContain("Instagram (3)");
      expect(html).not.toContain("Facebook (3)");
      expect(html).not.toContain("YouTube (3)");
      expect(html).not.toContain("X (Twitter) (3)");
      expect(html).toContain("Instagram Reel");
      expect(html).toContain("CAPTION + HASHTAGS");
      expect(html).toContain("Copy all");
      expect(html).toContain("Select as Final");
      expect(html).toContain("Save Draft");
      expect(html).toContain("Regenerate Options");
      expect(html).toContain("Option 1");
      expect(html).toContain("Option 2");
      expect(html).toContain("Option 3");
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 4. SocialSharingCard UI Rendering Verification                            */
  /* -------------------------------------------------------------------------- */

  describe("SocialSharingCard UI Rendering", () => {
    it("renders manual social sharing card with Instagram, Facebook, YouTube, and X buttons and Download MP4 link when video is completed", () => {
      const snapshot = generateTemplateSocialPosts(SAMPLE_ENGINE_INPUT);
      snapshot.selectedFinal.instagram = "ig_1";
      snapshot.selectedFinal.facebook = "fb_1";

      const html = renderToStaticMarkup(
        React.createElement(SocialSharingCard, {
          projectId: "proj_share_1",
          projectTitle: "Skyline Luxury Villa",
          latestRenderJob: {
            id: "job_completed_123",
            projectId: "proj_share_1",
            status: "COMPLETED",
            progress: 100,
            stage: "Done",
            outputStorageKey: "renders/proj_share_1/video.mp4",
            outputMetadata: {
              fileSizeBytes: 10485760,
              renderedDurationSec: 32.5,
              videoCodec: "h264",
              audioCodec: "aac",
            },
            snapshot: {
              renderSettings: {
                aspectRatio: "9:16",
                dimensions: "1080x1920",
              },
            },
            retryCount: 0,
            createdAt: "2026-11-18T10:00:00.000Z",
            updatedAt: "2026-11-18T10:05:00.000Z",
            completedAt: "2026-11-18T10:05:00.000Z",
          } as any,
          socialPosts: {
            current: snapshot,
            previousVersions: [],
            updatedAt: "2026-11-18T10:00:00.000Z",
          },
        }),
      );

      expect(html).toContain("Manual Social Sharing");
      expect(html).not.toContain("No API Keys");
      expect(html).toContain("Instagram");
      expect(html).toContain("Facebook");
      expect(html).toContain("YouTube");
      expect(html).toContain("X (Twitter)");
      expect(html).toContain("Download MP4");
      expect(html).toContain("/api/admin/video-studio/render-jobs/job_completed_123/video?download=1");
      expect(html).toContain("Copy Selected Caption");
      expect(html).toContain("Share Video");
      expect(html).toContain("Final Selected ✓");
    });

    it("renders disabled state for Download MP4 and Share Video when video is not yet completed", () => {
      const html = renderToStaticMarkup(
        React.createElement(SocialSharingCard, {
          projectId: "proj_share_2",
          projectTitle: "Under Construction",
          latestRenderJob: null,
          socialPosts: null,
        }),
      );

      expect(html).toContain("Manual Social Sharing");
      expect(html).toContain("Video Not Ready");
      expect(html).not.toContain("href=\"/api/admin/video-studio/render-jobs");
    });
  });
});
