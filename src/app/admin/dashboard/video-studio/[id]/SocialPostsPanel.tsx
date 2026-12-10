"use client";

import { useState } from "react";
import {
  SOCIAL_POST_LIMITS,
  SOCIAL_POST_PLATFORMS,
  SOCIAL_POST_PLATFORM_LABELS,
  countXPostCharacters,
  formatFacebookFullPost,
  formatInstagramFullCaption,
  hasProtectedSocialPostsChanges,
  sanitizeHashtag,
  type FacebookPostOption,
  type InstagramPostOption,
  type RenderJobSummary,
  type SocialPostPlatform,
  type SocialPostsSnapshot,
  type SocialPostsState,
  type XPostOption,
  type YouTubePostOption,
} from "@/lib/video-studio/schemas";
import {
  generateSocialPostsAction,
  restoreSocialPostsVersionAction,
  saveSocialPostsAction,
} from "@/lib/actions/video-studio";
import SocialSharingCard from "./SocialSharingCard";

type Props = {
  projectId: string;
  projectTitle?: string;
  latestRenderJob?: RenderJobSummary | null;
  projectLanguage: string;
  initialSocialPosts: SocialPostsState | null;
  hasUnsavedScriptChanges: boolean;
  onSaveProjectScriptFirst?: () => Promise<void> | void;
  onSocialPostsChange?: (state: SocialPostsState | null) => void;
};

const cardCls = "rounded-xl border border-neutral-200 bg-white shadow-xs";
const btnCls =
  "rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 transition disabled:opacity-50 disabled:cursor-not-allowed";
const btnPrimaryCls =
  "rounded-lg bg-neutral-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 transition disabled:opacity-50 disabled:cursor-not-allowed";
const inputCls =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none";

export default function SocialPostsPanel({
  projectId,
  projectTitle = "Real Estate Video",
  latestRenderJob = null,
  projectLanguage,
  initialSocialPosts,
  hasUnsavedScriptChanges,
  onSocialPostsChange,
}: Props) {
  const [socialState, setSocialState] = useState<SocialPostsState | null>(initialSocialPosts);
  const [draftCurrent, setDraftCurrent] = useState<SocialPostsSnapshot | null>(
    initialSocialPosts?.current ?? null,
  );
  const [activePlatform, setActivePlatform] = useState<SocialPostPlatform>("instagram");
  const [websiteUrl, setWebsiteUrl] = useState<string>("https://rebx.app");
  const [editingIgId, setEditingIgId] = useState<string | null>(null);
  const [editingFbId, setEditingFbId] = useState<string | null>(null);
  const [editingYtId, setEditingYtId] = useState<string | null>(null);
  const [editingXId, setEditingXId] = useState<string | null>(null);

  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [showConfirmRegenerate, setShowConfirmRegenerate] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const busy = isGenerating || isSaving || isRestoring;

  async function handleCopy(key: string, text: string, label: string) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedKey(key);
      setSuccessMessage(`Copied ${label} to clipboard.`);
      setErrorMessage(null);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setErrorMessage("Unable to access clipboard. Please copy the text manually.");
    }
  }

  function hasEditsOrFinals(): boolean {
    if (isDirty) return true;
    if (draftCurrent) {
      if (
        draftCurrent.selectedFinal.instagram ||
        draftCurrent.selectedFinal.facebook ||
        draftCurrent.selectedFinal.youtube ||
        draftCurrent.selectedFinal.x
      ) {
        return true;
      }
      if (
        draftCurrent.instagram.some((o) => o.isEdited) ||
        (draftCurrent.facebook?.some((o) => o.isEdited) ?? false) ||
        draftCurrent.youtube.some((o) => o.isEdited) ||
        draftCurrent.x.some((o) => o.isEdited)
      ) {
        return true;
      }
    }
    return hasProtectedSocialPostsChanges(socialState);
  }

  async function runGenerate(regenerate: boolean, confirmOverwrite: boolean) {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (regenerate && !confirmOverwrite && hasEditsOrFinals()) {
      setShowConfirmRegenerate(true);
      return;
    }

    setShowConfirmRegenerate(false);
    setIsGenerating(true);
    try {
      const res = await generateSocialPostsAction({
        projectId,
        language: projectLanguage || "English",
        websiteUrl: websiteUrl.trim() || "https://rebx.app",
        regenerate,
        confirmOverwrite,
      });

      if (!res.ok) {
        if (res.error.startsWith("CONFIRM_OVERWRITE_REQUIRED")) {
          setShowConfirmRegenerate(true);
          return;
        }
        setErrorMessage(res.error);
        return;
      }

      setSocialState(res.data.socialPosts);
      setDraftCurrent(res.data.socialPosts.current);
      onSocialPostsChange?.(res.data.socialPosts);
      setIsDirty(false);
      setSuccessMessage(
        regenerate
          ? "Regenerated social media options from your saved script. Previous version was archived safely."
          : "Generated 3 options each for Instagram, Facebook, YouTube, and X from your saved video script.",
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to generate social posts.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleSaveDraft(snapshotToSave?: SocialPostsSnapshot, customSuccessMsg?: string) {
    const target = snapshotToSave ?? draftCurrent;
    if (!target) return;

    // Client-side X character guard before submitting
    for (const xOpt of target.x) {
      const count = countXPostCharacters(xOpt.post);
      if (count > SOCIAL_POST_LIMITS.xPostMax) {
        setErrorMessage(
          `X Option (${xOpt.styleLabel}) is ${count} characters — please trim it to ${SOCIAL_POST_LIMITS.xPostMax} characters or fewer before saving.`,
        );
        setActivePlatform("x");
        return;
      }
    }

    setErrorMessage(null);
    setSuccessMessage(null);
    setIsSaving(true);
    try {
      const res = await saveSocialPostsAction({
        projectId,
        current: target,
      });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setSocialState(res.data.socialPosts);
      setDraftCurrent(res.data.socialPosts.current);
      onSocialPostsChange?.(res.data.socialPosts);
      setIsDirty(false);
      setSuccessMessage(customSuccessMsg ?? "Saved social post edits and final selections.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save social posts.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleRestoreVersion(versionId: string) {
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsRestoring(true);
    try {
      const res = await restoreSocialPostsVersionAction({ projectId, versionId });
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setSocialState(res.data.socialPosts);
      setDraftCurrent(res.data.socialPosts.current);
      onSocialPostsChange?.(res.data.socialPosts);
      setIsDirty(false);
      setShowHistory(false);
      setSuccessMessage("Restored previous social posts version (current version was archived).");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to restore previous version.");
    } finally {
      setIsRestoring(false);
    }
  }

  /* ----- Local Field Updaters ----- */

  function updateInstagramOption(id: string, patch: Partial<InstagramPostOption>) {
    if (!draftCurrent) return;
    setDraftCurrent({
      ...draftCurrent,
      instagram: draftCurrent.instagram.map((opt) =>
        opt.id === id ? { ...opt, ...patch, isEdited: true } : opt,
      ),
    });
    setIsDirty(true);
  }

  function updateInstagramFullCaption(id: string, newFullCaption: string) {
    if (!draftCurrent) return;

    const hashtagMatches = Array.from(newFullCaption.matchAll(/#[\p{L}\p{N}_]+/gu))
      .map((m) => sanitizeHashtag(m[0]))
      .filter(Boolean);
    const uniqueTags = Array.from(new Set(hashtagMatches)).slice(
      0,
      SOCIAL_POST_LIMITS.instagramHashtagsMax,
    );

    const lines = newFullCaption.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsedHook = lines[0] || "REBX Real Estate Insight";

    setDraftCurrent({
      ...draftCurrent,
      instagram: draftCurrent.instagram.map((opt) =>
        opt.id === id
          ? {
              ...opt,
              fullCaption: newFullCaption,
              hook: parsedHook.slice(0, 500),
              hashtags: uniqueTags.length > 0 ? uniqueTags : opt.hashtags,
              isEdited: true,
            }
          : opt,
      ),
    });
    setIsDirty(true);
  }

  function updateFacebookOption(id: string, patch: Partial<FacebookPostOption>) {
    if (!draftCurrent) return;
    setDraftCurrent({
      ...draftCurrent,
      facebook: (draftCurrent.facebook || []).map((opt) =>
        opt.id === id ? { ...opt, ...patch, isEdited: true } : opt,
      ),
    });
    setIsDirty(true);
  }

  function updateFacebookFullPost(id: string, newFullPost: string) {
    if (!draftCurrent) return;

    const hashtagMatches = Array.from(newFullPost.matchAll(/#[\p{L}\p{N}_]+/gu))
      .map((m) => sanitizeHashtag(m[0]))
      .filter(Boolean);
    const uniqueTags = Array.from(new Set(hashtagMatches)).slice(0, 10);

    const lines = newFullPost.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsedHook = lines[0] || "REBX Real Estate Insight";

    setDraftCurrent({
      ...draftCurrent,
      facebook: (draftCurrent.facebook || []).map((opt) =>
        opt.id === id
          ? {
              ...opt,
              fullPost: newFullPost,
              hook: parsedHook.slice(0, 500),
              hashtags: uniqueTags.length > 0 ? uniqueTags : opt.hashtags,
              isEdited: true,
            }
          : opt,
      ),
    });
    setIsDirty(true);
  }

  function updateYouTubeOption(id: string, patch: Partial<YouTubePostOption>) {
    if (!draftCurrent) return;
    setDraftCurrent({
      ...draftCurrent,
      youtube: draftCurrent.youtube.map((opt) =>
        opt.id === id ? { ...opt, ...patch, isEdited: true } : opt,
      ),
    });
    setIsDirty(true);
  }

  function updateXOption(id: string, patch: Partial<XPostOption>) {
    if (!draftCurrent) return;
    setDraftCurrent({
      ...draftCurrent,
      x: draftCurrent.x.map((opt) => (opt.id === id ? { ...opt, ...patch, isEdited: true } : opt)),
    });
    setIsDirty(true);
  }

  async function handleSelectFinal(platform: SocialPostPlatform, optionId: string) {
    if (!draftCurrent) return;
    const isAlreadySelected = draftCurrent.selectedFinal[platform] === optionId;
    const nextSnapshot: SocialPostsSnapshot = {
      ...draftCurrent,
      selectedFinal: {
        ...draftCurrent.selectedFinal,
        [platform]: isAlreadySelected ? null : optionId,
      },
    };
    setDraftCurrent(nextSnapshot);
    await handleSaveDraft(
      nextSnapshot,
      isAlreadySelected
        ? `Cleared final selection for ${SOCIAL_POST_PLATFORM_LABELS[platform]}.`
        : `Selected final ${SOCIAL_POST_PLATFORM_LABELS[platform]} option and saved.`,
    );
  }

  const previousVersions = socialState?.previousVersions ?? [];

  return (
    <div className="space-y-3">
      {/* Header & Controls Card */}
      <div className={`${cardCls} p-3.5 space-y-2.5`}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-neutral-900">Social Media Content</h2>
            <p className="text-[11px] text-neutral-500">
              Generates 3 distinct options each for Instagram, Facebook, YouTube, and X directly from your saved video script.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {previousVersions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={btnCls}
                disabled={busy}
              >
                {showHistory ? "Hide Previous Versions" : `Previous Versions (${previousVersions.length})`}
              </button>
            )}

            {draftCurrent && (
              <button
                type="button"
                onClick={() => handleSaveDraft()}
                disabled={busy || !isDirty}
                className={btnCls}
              >
                {isSaving ? "Saving…" : isDirty ? "Save Draft *" : "Saved"}
              </button>
            )}

            {draftCurrent ? (
              <button
                type="button"
                onClick={() => runGenerate(true, false)}
                disabled={busy}
                className={btnPrimaryCls}
              >
                {isGenerating ? "Regenerating…" : "Regenerate Options"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => runGenerate(false, false)}
                disabled={busy}
                className={btnPrimaryCls}
              >
                {isGenerating ? "Generating…" : "Generate Social Posts"}
              </button>
            )}
          </div>
        </div>

        {/* Unsaved Script Warning */}
        {hasUnsavedScriptChanges && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Unsaved script edits detected:</strong> Social posts are generated strictly from the{" "}
            <strong>saved</strong> database script. Click <strong>Save as Draft</strong> in the bottom bar first if
            you want your latest scene edits included.
          </div>
        )}

        {/* Controls & Metadata Combined Inline Row */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-neutral-100 pt-2 text-[11px] text-neutral-500">
          <div className="flex items-center gap-1.5">
            <label className="font-medium text-neutral-600 whitespace-nowrap">REBX Link:</label>
            <input
              type="url"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              disabled={busy}
              placeholder="https://rebx.app"
              className="w-44 sm:w-56 rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
            />
          </div>

          {draftCurrent && (
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Generated:{" "}
                <strong className="text-neutral-800">
                  {new Date(draftCurrent.generatedAt).toLocaleString("en-IN")}
                </strong>
              </span>
              <span>·</span>
              <span>
                Language: <strong className="text-neutral-800">{draftCurrent.language}</strong>
              </span>
              <span>·</span>
              <span>
                Variant: <strong className="text-neutral-800">#{draftCurrent.variantIndex + 1}</strong>
              </span>
              {draftCurrent.extractedKeywords.length > 0 && (
                <>
                  <span>·</span>
                  <div className="flex flex-wrap items-center gap-1">
                    <span>Keywords:</span>
                    {draftCurrent.extractedKeywords.slice(0, 5).map((kw) => (
                      <span
                        key={kw}
                        className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-700"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Notifications */}
        {errorMessage && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {errorMessage}
          </div>
        )}
        {successMessage && !errorMessage && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
          >
            {successMessage}
          </div>
        )}

        {/* Regeneration Confirmation Banner */}
        {showConfirmRegenerate && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
            <p className="text-xs font-semibold text-amber-950">
              Preserve your edits before regenerating?
            </p>
            <p className="text-xs text-amber-900">
              You have edited options or selected a Final version. Regenerating will{" "}
              <strong>archive your current version into Previous Versions</strong> so nothing is lost, and create a
              fresh set of template options.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => runGenerate(true, true)}
                disabled={busy}
                className={btnPrimaryCls}
              >
                Archive Current &amp; Regenerate
              </button>
              <button
                type="button"
                onClick={() => setShowConfirmRegenerate(false)}
                disabled={busy}
                className={btnCls}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Previous Versions Drawer */}
        {showHistory && previousVersions.length > 0 && (
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 space-y-2">
            <h3 className="text-xs font-semibold text-neutral-800">Archived Social Post Versions</h3>
            <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
              {previousVersions.map((ver) => {
                const finalsCount = [
                  ver.selectedFinal.instagram,
                  ver.selectedFinal.facebook,
                  ver.selectedFinal.youtube,
                  ver.selectedFinal.x,
                ].filter(Boolean).length;
                const editedCount =
                  ver.instagram.filter((o) => o.isEdited).length +
                  (ver.facebook?.filter((o) => o.isEdited).length ?? 0) +
                  ver.youtube.filter((o) => o.isEdited).length +
                  ver.x.filter((o) => o.isEdited).length;

                return (
                  <li
                    key={ver.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium text-neutral-900">
                        {ver.language} · Variant #{ver.variantIndex + 1}{" "}
                        <span className="text-neutral-500 font-normal">
                          ({new Date(ver.generatedAt).toLocaleString("en-IN")})
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        {finalsCount} final selected · {editedCount} edited option{editedCount === 1 ? "" : "s"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreVersion(ver.id)}
                      disabled={busy}
                      className={btnCls}
                    >
                      {isRestoring ? "Restoring…" : "Restore Version"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {/* Empty State */}
      {!draftCurrent && !isGenerating && (
        <div className={`${cardCls} p-10 text-center space-y-3`}>
          <p className="text-sm font-semibold text-neutral-900">No social posts generated yet</p>
          <p className="text-xs text-neutral-600 max-w-md mx-auto">
            Click <strong>Generate Social Posts</strong> above to create 3 Instagram captions, 3 Facebook posts,
            3 YouTube title/description/tag sets, and 3 X posts from your saved video script.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => runGenerate(false, false)}
              disabled={busy}
              className={btnPrimaryCls}
            >
              Generate Social Posts
            </button>
          </div>
        </div>
      )}

      {/* Loading State */}
      {isGenerating && (
        <div className={`${cardCls} p-8 text-center space-y-2`}>
          <p className="text-xs font-medium text-neutral-700">
            Extracting script highlights, keywords, and formatting social posts…
          </p>
        </div>
      )}

      {/* Platform Tabs & Options */}
      {draftCurrent && !isGenerating && (
        <div className="space-y-4">
          {/* Manual Social Sharing Section */}
          <SocialSharingCard
            projectId={projectId}
            projectTitle={projectTitle}
            latestRenderJob={latestRenderJob}
            socialPosts={socialState}
            currentSnapshot={draftCurrent}
            onSelectPlatformTab={(platform) => setActivePlatform(platform)}
          />

          {/* Platform Tab Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Social Media Platforms">
              {SOCIAL_POST_PLATFORMS.map((platform) => {
                const isActive = activePlatform === platform;
                const hasFinal = Boolean(draftCurrent.selectedFinal[platform]);
                return (
                  <button
                    key={platform}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActivePlatform(platform)}
                    className={`rounded-lg px-3.5 py-2 text-xs font-medium transition flex items-center gap-2 ${
                      isActive
                        ? "bg-neutral-900 text-white shadow-xs"
                        : "border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
                    }`}
                  >
                    <span>{SOCIAL_POST_PLATFORM_LABELS[platform]}</span>
                    {hasFinal && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          isActive
                            ? "bg-emerald-500 text-white"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        Final
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {isDirty && <span className="text-[11px] font-medium text-amber-700">Unsaved edits</span>}
              <button
                type="button"
                onClick={() => handleSaveDraft()}
                disabled={busy || !isDirty}
                className={btnPrimaryCls}
              >
                {isSaving ? "Saving Draft…" : "Save Draft"}
              </button>
            </div>
          </div>

          {/* INSTAGRAM TAB */}
          {activePlatform === "instagram" && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-rose-600 mb-1">Instagram Reel</h3>
              {draftCurrent.instagram.map((opt, idx) => {
                const isFinal = draftCurrent.selectedFinal.instagram === opt.id;
                const fullCaption = formatInstagramFullCaption(opt);
                const charCount = fullCaption.length;
                const overLimit = charCount > SOCIAL_POST_LIMITS.instagramCaptionMax;
                const isEditing = editingIgId === opt.id;

                return (
                  <div
                    key={opt.id}
                    className={`${cardCls} p-4 space-y-2.5 ${
                      isFinal ? "border-emerald-500 ring-1 ring-emerald-200" : ""
                    }`}
                  >
                    {/* Top Row: Option N on left, Select as Final / Edit / Copy all on right */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-neutral-800">Option {idx + 1}</span>
                        {opt.isEdited && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                            Edited
                          </span>
                        )}
                        {isFinal && (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Final Selected ✓
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectFinal("instagram", opt.id)}
                          className={
                            isFinal
                              ? "font-semibold text-emerald-600 hover:text-emerald-700 transition"
                              : "text-neutral-500 hover:text-neutral-900 transition"
                          }
                        >
                          {isFinal ? "Final Selected ✓" : "Select as Final"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() => setEditingIgId(isEditing ? null : opt.id)}
                          className="text-neutral-500 hover:text-neutral-900 transition"
                        >
                          {isEditing ? "Done" : "Edit"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(`${opt.id}_all`, fullCaption, `Instagram Option ${idx + 1}`)
                          }
                          className="text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                        >
                          {copiedKey === `${opt.id}_all` ? "Copied!" : "Copy all"}
                        </button>
                      </div>
                    </div>

                    {/* Second Row: CAPTION + HASHTAGS on left, Copy on right */}
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-neutral-800">
                        CAPTION + HASHTAGS
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(`${opt.id}_caption`, fullCaption, `Instagram Option ${idx + 1} Caption`)
                        }
                        className="text-xs text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                      >
                        {copiedKey === `${opt.id}_caption` ? "Copied!" : "Copy"}
                      </button>
                    </div>

                    {/* Main Content Area */}
                    {isEditing ? (
                      <div className="space-y-2 pt-1">
                        <textarea
                          rows={11}
                          value={fullCaption}
                          onChange={(e) => updateInstagramFullCaption(opt.id, e.target.value)}
                          className="w-full rounded-lg border border-neutral-300 bg-white p-3 text-xs leading-relaxed text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="Write your Instagram Reel caption with hashtags..."
                        />
                        <div className="flex items-center justify-between text-[11px] text-neutral-500">
                          <span>Edit the full caption and hashtags directly. Click <strong>Done</strong> when finished.</span>
                          <button
                            type="button"
                            onClick={() => setEditingIgId(null)}
                            className="font-medium text-neutral-800 hover:underline"
                          >
                            Done Editing
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-line text-xs leading-relaxed text-neutral-800 select-text pt-1">
                        {fullCaption}
                      </div>
                    )}

                    {/* Bottom Meta */}
                    <div className="pt-1">
                      <span
                        className={
                          overLimit
                            ? "text-[11px] font-semibold text-red-600"
                            : "text-[11px] text-neutral-400 font-normal"
                        }
                      >
                        {charCount.toLocaleString()} of {SOCIAL_POST_LIMITS.instagramCaptionMax.toLocaleString()} characters
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* FACEBOOK TAB */}
          {activePlatform === "facebook" && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 mb-1">Facebook</h3>
              {(draftCurrent.facebook || []).map((opt, idx) => {
                const isFinal = draftCurrent.selectedFinal.facebook === opt.id;
                const fullPost = formatFacebookFullPost(opt);
                const charCount = fullPost.length;
                const isEditing = editingFbId === opt.id;

                return (
                  <div
                    key={opt.id}
                    className={`${cardCls} p-4 space-y-2.5 ${
                      isFinal ? "border-emerald-500 ring-1 ring-emerald-200" : ""
                    }`}
                  >
                    {/* Top Row: Option N on left, Select as Final / Edit / Copy all on right */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-neutral-800">Option {idx + 1}</span>
                        {opt.isEdited && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                            Edited
                          </span>
                        )}
                        {isFinal && (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Final Selected ✓
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectFinal("facebook", opt.id)}
                          className={
                            isFinal
                              ? "font-semibold text-emerald-600 hover:text-emerald-700 transition"
                              : "text-neutral-500 hover:text-neutral-900 transition"
                          }
                        >
                          {isFinal ? "Final Selected ✓" : "Select as Final"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() => setEditingFbId(isEditing ? null : opt.id)}
                          className="text-neutral-500 hover:text-neutral-900 transition"
                        >
                          {isEditing ? "Done" : "Edit"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(`${opt.id}_all`, fullPost, `Facebook Option ${idx + 1}`)
                          }
                          className="text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                        >
                          {copiedKey === `${opt.id}_all` ? "Copied!" : "Copy all"}
                        </button>
                      </div>
                    </div>

                    {/* Second Row: POST on left, Copy on right */}
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-neutral-800">
                        POST
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(`${opt.id}_post`, fullPost, `Facebook Option ${idx + 1} Post`)
                        }
                        className="text-xs text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                      >
                        {copiedKey === `${opt.id}_post` ? "Copied!" : "Copy"}
                      </button>
                    </div>

                    {/* Content Area */}
                    {isEditing ? (
                      <div className="space-y-1.5 pt-0.5">
                        <textarea
                          rows={6}
                          value={opt.fullPost ?? fullPost}
                          onChange={(e) => updateFacebookFullPost(opt.id, e.target.value)}
                          className="w-full rounded-lg border border-neutral-300 bg-white p-2.5 text-xs leading-relaxed text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="Write your Facebook post..."
                        />
                        <div className="flex items-center justify-between text-[11px] text-neutral-500">
                          <span>Edit your post directly. Click <strong>Done</strong> when finished.</span>
                          <button
                            type="button"
                            onClick={() => setEditingFbId(null)}
                            className="font-medium text-neutral-800 hover:underline"
                          >
                            Done Editing
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-line text-xs leading-relaxed text-neutral-800 select-text py-0.5">
                        {fullPost}
                      </div>
                    )}

                    {/* Bottom Meta */}
                    <div className="pt-0.5">
                      <span className="text-[11px] text-neutral-400 font-normal">
                        {charCount} characters
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* YOUTUBE TAB */}
          {activePlatform === "youtube" && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-red-600 mb-1">YouTube</h3>
              {draftCurrent.youtube.map((opt, idx) => {
                const isFinal = draftCurrent.selectedFinal.youtube === opt.id;
                const titleOver = opt.title.length > SOCIAL_POST_LIMITS.youtubeTitleMax;
                const descOver = opt.description.length > SOCIAL_POST_LIMITS.youtubeDescriptionMax;
                const fullYoutubeText = `Title:\n${opt.title}\n\nDescription:\n${opt.description}\n\nTags:\n${opt.tags.join(", ")}`;

                return (
                  <div
                    key={opt.id}
                    className={`${cardCls} p-4 space-y-2.5 ${
                      isFinal ? "border-emerald-500 ring-1 ring-emerald-200" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-neutral-800">Option {idx + 1}</span>
                        {opt.isEdited && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                            Edited
                          </span>
                        )}
                        {isFinal && (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Final Selected ✓
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectFinal("youtube", opt.id)}
                          className={
                            isFinal
                              ? "font-semibold text-emerald-600 hover:text-emerald-700 transition"
                              : "text-neutral-500 hover:text-neutral-900 transition"
                          }
                        >
                          {isFinal ? "Final Selected ✓" : "Select as Final"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(`${opt.id}_all`, fullYoutubeText, `YouTube Option ${idx + 1}`)
                          }
                          className="text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                        >
                          {copiedKey === `${opt.id}_all` ? "Copied!" : "Copy all"}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                            Title ({opt.title.length}/{SOCIAL_POST_LIMITS.youtubeTitleMax})
                          </label>
                          <button
                            type="button"
                            onClick={() => handleCopy(`${opt.id}_title`, opt.title, "YouTube Title")}
                            className="text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            {copiedKey === `${opt.id}_title` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <input
                          type="text"
                          value={opt.title}
                          onChange={(e) => updateYouTubeOption(opt.id, { title: e.target.value })}
                          className={`${inputCls} ${titleOver ? "border-red-400" : ""}`}
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                            Description ({opt.description.length}/{SOCIAL_POST_LIMITS.youtubeDescriptionMax})
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`${opt.id}_desc`, opt.description, "YouTube Description")
                            }
                            className="text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            {copiedKey === `${opt.id}_desc` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <textarea
                          rows={4}
                          value={opt.description}
                          onChange={(e) => updateYouTubeOption(opt.id, { description: e.target.value })}
                          className={`${inputCls} ${descOver ? "border-red-400" : ""}`}
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                            Tags (comma separated)
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`${opt.id}_tags`, opt.tags.join(", "), "YouTube Tags")
                            }
                            className="text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            {copiedKey === `${opt.id}_tags` ? "Copied!" : "Copy"}
                          </button>
                        </div>
                        <input
                          type="text"
                          value={opt.tags.join(", ")}
                          onChange={(e) => {
                            const tags = e.target.value
                              .split(",")
                              .map((t) => t.trim())
                              .filter(Boolean);
                            updateYouTubeOption(opt.id, { tags });
                          }}
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* X (TWITTER) TAB */}
          {activePlatform === "x" && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-neutral-900 mb-1">X (Twitter)</h3>
              {draftCurrent.x.map((opt, idx) => {
                const isFinal = draftCurrent.selectedFinal.x === opt.id;
                const xChars = countXPostCharacters(opt.post);
                const overLimit = xChars > SOCIAL_POST_LIMITS.xPostMax;
                const isEditing = editingXId === opt.id;

                return (
                  <div
                    key={opt.id}
                    className={`${cardCls} p-4 space-y-2 ${
                      isFinal ? "border-emerald-500 ring-1 ring-emerald-200" : ""
                    }`}
                  >
                    {/* Top Row: Option N on left, Select as Final / Edit / Copy all on right */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-neutral-800">Option {idx + 1}</span>
                        {opt.isEdited && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                            Edited
                          </span>
                        )}
                        {isFinal && (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Final Selected ✓
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectFinal("x", opt.id)}
                          className={
                            isFinal
                              ? "font-semibold text-emerald-600 hover:text-emerald-700 transition"
                              : "text-neutral-500 hover:text-neutral-900 transition"
                          }
                        >
                          {isFinal ? "Final Selected ✓" : "Select as Final"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() => setEditingXId(isEditing ? null : opt.id)}
                          className="text-neutral-500 hover:text-neutral-900 transition"
                        >
                          {isEditing ? "Done" : "Edit"}
                        </button>
                        <span className="text-neutral-300">·</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(`${opt.id}_all`, opt.post, `X Option ${idx + 1}`)}
                          className="text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                        >
                          {copiedKey === `${opt.id}_all` ? "Copied!" : "Copy all"}
                        </button>
                      </div>
                    </div>

                    {/* Second Row: POST on left, Copy on right */}
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-neutral-800">
                        POST
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(`${opt.id}_post`, opt.post, `X Option ${idx + 1} Post`)}
                        className="text-xs text-neutral-500 hover:text-neutral-900 transition cursor-pointer"
                      >
                        {copiedKey === `${opt.id}_post` ? "Copied!" : "Copy"}
                      </button>
                    </div>

                    {/* Content Area */}
                    {isEditing ? (
                      <div className="space-y-1.5 pt-0.5">
                        <textarea
                          rows={3}
                          value={opt.post}
                          onChange={(e) => updateXOption(opt.id, { post: e.target.value })}
                          className={`w-full rounded-lg border bg-white p-2.5 text-xs leading-relaxed text-neutral-900 focus:outline-none ${
                            overLimit
                              ? "border-red-500 focus:border-red-600"
                              : "border-neutral-300 focus:border-neutral-900"
                          }`}
                          placeholder="Write your X post..."
                        />
                        <div className="flex items-center justify-between text-[11px] text-neutral-500">
                          <span>Edit your post directly. Click <strong>Done</strong> when finished.</span>
                          <button
                            type="button"
                            onClick={() => setEditingXId(null)}
                            className="font-medium text-neutral-800 hover:underline"
                          >
                            Done Editing
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="whitespace-pre-line text-xs leading-relaxed text-neutral-800 select-text py-0.5">
                        {opt.post}
                      </div>
                    )}

                    {/* Bottom Meta */}
                    <div className="pt-0.5">
                      <span
                        className={
                          overLimit
                            ? "text-[11px] font-semibold text-red-600"
                            : "text-[11px] text-neutral-400 font-normal"
                        }
                      >
                        {xChars} of {SOCIAL_POST_LIMITS.xPostMax} characters (link counts as {SOCIAL_POST_LIMITS.xUrlWeight})
                      </span>
                      {overLimit && (
                        <span className="ml-2 font-medium text-red-600 text-[11px]">
                          Exceeds limit by {xChars - SOCIAL_POST_LIMITS.xPostMax} chars
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
