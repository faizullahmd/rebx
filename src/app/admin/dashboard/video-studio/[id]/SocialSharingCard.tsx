"use client";

import { useState } from "react";
import {
  formatFacebookFullPost,
  formatInstagramFullCaption,
  type RenderJobSummary,
  type SocialPostPlatform,
  type SocialPostsSnapshot,
  type SocialPostsState,
} from "@/lib/video-studio/schemas";

interface SocialSharingCardProps {
  projectId: string;
  projectTitle: string;
  latestRenderJob: RenderJobSummary | null;
  socialPosts: SocialPostsState | null;
  currentSnapshot?: SocialPostsSnapshot | null;
  onNavigateToSocial?: () => void;
  onSelectPlatformTab?: (platform: SocialPostPlatform) => void;
  className?: string;
}

interface PlatformModalInfo {
  platform: "instagram" | "facebook" | "youtube" | "x";
  platformName: string;
  urlOpened: string;
  copiedContentSummary: string;
  steps: string[];
}

export default function SocialSharingCard({
  projectTitle,
  latestRenderJob,
  socialPosts,
  currentSnapshot,
  onNavigateToSocial,
  onSelectPlatformTab,
  className = "",
}: SocialSharingCardProps) {
  const [modalInfo, setModalInfo] = useState<PlatformModalInfo | null>(null);
  const [missingPlatformAlert, setMissingPlatformAlert] = useState<string | null>(null);
  const [copySuccessToast, setCopySuccessToast] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState<boolean>(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const isCompleted =
    latestRenderJob?.status === "COMPLETED" && Boolean(latestRenderJob.outputStorageKey);
  const downloadUrl = latestRenderJob?.id
    ? `/api/admin/video-studio/render-jobs/${encodeURIComponent(latestRenderJob.id)}/video?download=1`
    : "";

  const activeSnapshot = currentSnapshot ?? socialPosts?.current ?? null;
  const selectedFinal = activeSnapshot?.selectedFinal;

  function showToast(msg: string) {
    setCopySuccessToast(msg);
    setTimeout(() => {
      setCopySuccessToast((prev) => (prev === msg ? null : prev));
    }, 2500);
  }

  async function copyToClipboard(text: string): Promise<boolean> {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback if clipboard API fails
    }
    return false;
  }

  /* ----- Platform Handlers ----- */

  async function handleInstagramShare() {
    setMissingPlatformAlert(null);
    setShareError(null);

    const igId = selectedFinal?.instagram;
    const option = igId ? activeSnapshot?.instagram.find((o) => o.id === igId) : null;

    if (!option) {
      setMissingPlatformAlert(
        "No final Instagram caption selected. Please select one of the Instagram options below as Final.",
      );
      onSelectPlatformTab?.("instagram");
      return;
    }

    const fullCaption = formatInstagramFullCaption(option);
    await copyToClipboard(fullCaption);
    showToast("Instagram caption copied to clipboard!");

    const igUrl = "https://www.instagram.com/";
    if (typeof window !== "undefined") {
      window.open(igUrl, "_blank", "noopener,noreferrer");
    }

    setModalInfo({
      platform: "instagram",
      platformName: "Instagram",
      urlOpened: igUrl,
      copiedContentSummary: fullCaption.slice(0, 160) + (fullCaption.length > 160 ? "…" : ""),
      steps: [
        "Your selected Instagram caption and hashtags have been copied to your clipboard.",
        "Download your rendered MP4 video using the button below if you haven't already.",
        "In the newly opened Instagram tab, click Create (+) and choose Reel or Post.",
        "Upload the downloaded MP4 file.",
        "Paste (Ctrl+V / Cmd+V) the copied caption into Instagram and publish.",
      ],
    });
  }

  async function handleFacebookShare() {
    setMissingPlatformAlert(null);
    setShareError(null);

    const fbId = selectedFinal?.facebook;
    const option = fbId ? activeSnapshot?.facebook?.find((o) => o.id === fbId) : null;

    if (!option) {
      setMissingPlatformAlert(
        "No final Facebook post selected. Please select one of the Facebook options below as Final.",
      );
      onSelectPlatformTab?.("facebook");
      return;
    }

    const fullPost = formatFacebookFullPost(option);
    await copyToClipboard(fullPost);
    showToast("Facebook post copied to clipboard!");

    const fbUrl = "https://www.facebook.com/";
    if (typeof window !== "undefined") {
      window.open(fbUrl, "_blank", "noopener,noreferrer");
    }

    setModalInfo({
      platform: "facebook",
      platformName: "Facebook",
      urlOpened: fbUrl,
      copiedContentSummary: fullPost.slice(0, 160) + (fullPost.length > 160 ? "…" : ""),
      steps: [
        "Your selected Facebook post copy has been copied to your clipboard.",
        "Download your rendered MP4 video using the button below.",
        "In the newly opened Facebook tab, create a new post or video Reel.",
        "Attach the rendered MP4 file.",
        "Paste (Ctrl+V / Cmd+V) the copied post text into Facebook and publish.",
      ],
    });
  }

  async function handleYouTubeShare() {
    setMissingPlatformAlert(null);
    setShareError(null);

    const ytId = selectedFinal?.youtube;
    const option = ytId ? activeSnapshot?.youtube.find((o) => o.id === ytId) : null;

    if (!option) {
      setMissingPlatformAlert(
        "No final YouTube option selected. Please select one of the YouTube options below as Final.",
      );
      onSelectPlatformTab?.("youtube");
      return;
    }

    const organized = [
      `TITLE:\n${option.title}`,
      `DESCRIPTION:\n${option.description}`,
      `TAGS:\n${option.tags.join(", ")}`,
    ].join("\n\n");

    await copyToClipboard(organized);
    showToast("YouTube Title, Description & Tags copied!");

    const ytUrl = "https://studio.youtube.com/channel/UC/videos/upload?d=ud";
    if (typeof window !== "undefined") {
      window.open(ytUrl, "_blank", "noopener,noreferrer");
    }

    setModalInfo({
      platform: "youtube",
      platformName: "YouTube Studio",
      urlOpened: ytUrl,
      copiedContentSummary: `Title: ${option.title}`,
      steps: [
        "Your YouTube Title, Description, and Tags have been copied to your clipboard.",
        "Download your rendered MP4 video using the button below.",
        "In YouTube Studio, upload the downloaded MP4 video file.",
        "Paste the title and description into the corresponding upload fields.",
        "Add the copied tags under Show More > Tags, set visibility, and publish.",
      ],
    });
  }

  async function handleXShare() {
    setMissingPlatformAlert(null);
    setShareError(null);

    const xId = selectedFinal?.x;
    const option = xId ? activeSnapshot?.x.find((o) => o.id === xId) : null;

    if (!option) {
      setMissingPlatformAlert(
        "No final X post selected. Please select one of the X options below as Final.",
      );
      onSelectPlatformTab?.("x");
      return;
    }

    await copyToClipboard(option.post);
    showToast("X post copied to clipboard!");

    const xUrl = `https://x.com/compose/post?text=${encodeURIComponent(option.post)}`;
    if (typeof window !== "undefined") {
      window.open(xUrl, "_blank", "noopener,noreferrer");
    }

    setModalInfo({
      platform: "x",
      platformName: "X (Twitter)",
      urlOpened: xUrl,
      copiedContentSummary: option.post,
      steps: [
        "Your X post has been pre-filled in the X compose window (and copied to your clipboard).",
        "Download your rendered MP4 video using the button below.",
        "Click the Media icon in the X composer and attach the downloaded MP4 video.",
        "Review your tweet and click Post to publish manually.",
      ],
    });
  }

  /* ----- Copy Selected Caption Shortcut ----- */

  async function handleQuickCopySelected() {
    const parts: string[] = [];
    if (selectedFinal?.instagram) {
      const opt = activeSnapshot?.instagram.find((o) => o.id === selectedFinal.instagram);
      if (opt) parts.push(`--- INSTAGRAM ---\n${formatInstagramFullCaption(opt)}`);
    }
    if (selectedFinal?.facebook) {
      const opt = activeSnapshot?.facebook?.find((o) => o.id === selectedFinal.facebook);
      if (opt) parts.push(`--- FACEBOOK ---\n${formatFacebookFullPost(opt)}`);
    }
    if (selectedFinal?.youtube) {
      const opt = activeSnapshot?.youtube.find((o) => o.id === selectedFinal.youtube);
      if (opt) {
        parts.push(
          `--- YOUTUBE ---\nTITLE: ${opt.title}\n\nDESCRIPTION:\n${opt.description}\n\nTAGS: ${opt.tags.join(", ")}`,
        );
      }
    }
    if (selectedFinal?.x) {
      const opt = activeSnapshot?.x.find((o) => o.id === selectedFinal.x);
      if (opt) parts.push(`--- X (TWITTER) ---\n${opt.post}`);
    }

    if (parts.length === 0) {
      setMissingPlatformAlert(
        "No final social posts have been selected yet. Please select your preferred options as Final below.",
      );
      return;
    }

    const combined = parts.join("\n\n");
    await copyToClipboard(combined);
    showToast("Selected social captions copied to clipboard!");
  }

  /* ----- Web Share API (Phase 8) ----- */

  async function handleNativeShare() {
    setShareError(null);
    setMissingPlatformAlert(null);

    if (!latestRenderJob?.id || !isCompleted) {
      setShareError("Rendered video is not yet completed and available for sharing.");
      return;
    }

    if (typeof navigator === "undefined" || !navigator.share) {
      setShareError("Web Share is not supported on this browser. Please use 'Download MP4' instead.");
      return;
    }

    setIsSharing(true);
    try {
      // Pick first available selected caption as text preview
      let shareText = "";
      if (selectedFinal?.instagram) {
        const opt = activeSnapshot?.instagram.find((o) => o.id === selectedFinal.instagram);
        if (opt) shareText = formatInstagramFullCaption(opt);
      } else if (selectedFinal?.facebook) {
        const opt = activeSnapshot?.facebook?.find((o) => o.id === selectedFinal.facebook);
        if (opt) shareText = formatFacebookFullPost(opt);
      } else if (selectedFinal?.x) {
        const opt = activeSnapshot?.x.find((o) => o.id === selectedFinal.x);
        if (opt) shareText = opt.post;
      }

      const streamUrl = `/api/admin/video-studio/render-jobs/${encodeURIComponent(latestRenderJob.id)}/video`;
      const res = await fetch(streamUrl);
      if (!res.ok) {
        throw new Error(`Failed to load video stream (HTTP ${res.status}).`);
      }

      const blob = await res.blob();
      const sanitizedName =
        projectTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || "rebx-video";
      const file = new File([blob], `${sanitizedName}.mp4`, { type: "video/mp4" });

      const shareDataWithFile: ShareData = {
        title: projectTitle,
        text: shareText.slice(0, 500) || `${projectTitle} — REBX Real Estate`,
        files: [file],
      };

      if (navigator.canShare && navigator.canShare(shareDataWithFile)) {
        await navigator.share(shareDataWithFile);
        showToast("Shared video successfully!");
      } else {
        // Fallback to sharing metadata without file
        const shareDataWithoutFile: ShareData = {
          title: projectTitle,
          text: shareText.slice(0, 500) || `${projectTitle} — REBX Real Estate`,
        };
        if (navigator.canShare && navigator.canShare(shareDataWithoutFile)) {
          await navigator.share(shareDataWithoutFile);
          showToast("Shared details successfully!");
        } else {
          setShareError("Native file sharing is not supported by your browser or operating system.");
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        // User cancelled the share dialog - do not display an error
        return;
      }
      setShareError(
        err instanceof Error ? err.message : "Sharing failed. Please use Download MP4 instead.",
      );
    } finally {
      setIsSharing(false);
    }
  }

  return (
    <div className={`rounded-xl border border-neutral-200 bg-white p-3 space-y-2 shadow-xs ${className}`}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-neutral-900">Manual Social Sharing</span>
          <span className="text-[11px] text-neutral-500 hidden sm:inline">
            · Copy your approved captions and upload your rendered MP4 manually.
          </span>
        </div>
        {onNavigateToSocial && (
          <button
            type="button"
            onClick={onNavigateToSocial}
            className="text-[11px] font-medium text-blue-600 hover:underline"
          >
            Manage Social Posts →
          </button>
        )}
      </div>

      {/* Copy Success Toast */}
      {copySuccessToast && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 flex items-center justify-between">
          <span>✓ {copySuccessToast}</span>
        </div>
      )}

      {/* Missing Selected Caption Warning */}
      {missingPlatformAlert && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 space-y-1">
          <p>{missingPlatformAlert}</p>
          {onNavigateToSocial && (
            <button
              type="button"
              onClick={onNavigateToSocial}
              className="font-semibold text-amber-950 underline hover:no-underline block"
            >
              Go to Social Media Tab to select Final option →
            </button>
          )}
        </div>
      )}

      {/* Share Error Alert */}
      {shareError && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-[11px] text-red-800 space-y-1">
          <p>{shareError}</p>
          {isCompleted && downloadUrl && (
            <a
              href={downloadUrl}
              download
              className="inline-block font-semibold text-red-950 underline"
            >
              Click here to download MP4 manually
            </a>
          )}
        </div>
      )}

      {/* 4 Platform Buttons Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-0.5">
        {/* 1. Instagram */}
        <button
          type="button"
          onClick={handleInstagramShare}
          className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5 text-left hover:bg-neutral-100 hover:border-neutral-300 transition group cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600 text-[11px] font-bold text-white shadow-2xs">
              Ig
            </span>
            <div>
              <div className="text-xs font-semibold text-neutral-800 group-hover:text-neutral-900">
                Instagram
              </div>
              <div className="text-[10px] text-neutral-500">
                {selectedFinal?.instagram ? "Final Selected ✓" : "Needs Final"}
              </div>
            </div>
          </div>
          <span className="text-xs text-neutral-400 group-hover:text-neutral-700">↗</span>
        </button>

        {/* 2. Facebook */}
        <button
          type="button"
          onClick={handleFacebookShare}
          className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5 text-left hover:bg-neutral-100 hover:border-neutral-300 transition group cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600 text-[11px] font-bold text-white shadow-2xs">
              Fb
            </span>
            <div>
              <div className="text-xs font-semibold text-neutral-800 group-hover:text-neutral-900">
                Facebook
              </div>
              <div className="text-[10px] text-neutral-500">
                {selectedFinal?.facebook ? "Final Selected ✓" : "Needs Final"}
              </div>
            </div>
          </div>
          <span className="text-xs text-neutral-400 group-hover:text-neutral-700">↗</span>
        </button>

        {/* 3. YouTube */}
        <button
          type="button"
          onClick={handleYouTubeShare}
          className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5 text-left hover:bg-neutral-100 hover:border-neutral-300 transition group cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-red-600 text-[11px] font-bold text-white shadow-2xs">
              Yt
            </span>
            <div>
              <div className="text-xs font-semibold text-neutral-800 group-hover:text-neutral-900">
                YouTube
              </div>
              <div className="text-[10px] text-neutral-500">
                {selectedFinal?.youtube ? "Final Selected ✓" : "Needs Final"}
              </div>
            </div>
          </div>
          <span className="text-xs text-neutral-400 group-hover:text-neutral-700">↗</span>
        </button>

        {/* 4. X (Twitter) */}
        <button
          type="button"
          onClick={handleXShare}
          className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5 text-left hover:bg-neutral-100 hover:border-neutral-300 transition group cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-neutral-900 text-[11px] font-bold text-white shadow-2xs">
              X
            </span>
            <div>
              <div className="text-xs font-semibold text-neutral-800 group-hover:text-neutral-900">
                X (Twitter)
              </div>
              <div className="text-[10px] text-neutral-500">
                {selectedFinal?.x ? "Final Selected ✓" : "Needs Final"}
              </div>
            </div>
          </div>
          <span className="text-xs text-neutral-400 group-hover:text-neutral-700">↗</span>
        </button>
      </div>

      {/* Action Row: Download MP4 + Copy Selected Caption + Share Video */}
      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-neutral-100">
        {/* Download MP4 */}
        {isCompleted && downloadUrl ? (
          <a
            href={downloadUrl}
            download
            className="flex-1 sm:flex-initial text-center rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition shadow-2xs"
          >
            Download MP4
            {latestRenderJob?.outputMetadata?.fileSizeBytes && (
              <span className="ml-1 opacity-85 text-[11px] font-normal">
                ({(latestRenderJob.outputMetadata.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB)
              </span>
            )}
          </a>
        ) : (
          <button
            type="button"
            disabled
            className="flex-1 sm:flex-initial rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-1.5 text-xs font-medium text-neutral-400 cursor-not-allowed"
            title="Video must finish rendering before it can be downloaded."
          >
            Video Not Ready
          </button>
        )}

        {/* Copy Selected Caption */}
        <button
          type="button"
          onClick={handleQuickCopySelected}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 transition"
        >
          Copy Selected Caption
        </button>

        {/* Share Video Button */}
        <button
          type="button"
          disabled={!isCompleted || isSharing}
          onClick={handleNativeShare}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 transition cursor-pointer"
          title={
            isCompleted
              ? "Share video via browser native share"
              : "Render video first to enable native sharing"
          }
        >
          {isSharing ? "Sharing…" : "Share Video"}
        </button>
      </div>

      {/* Manual Upload Instructional Modal Dialog */}
      {modalInfo && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between">
              <div>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                  Content Copied ✓
                </span>
                <h3 className="text-base font-bold text-neutral-900 mt-1">
                  Manual Publishing on {modalInfo.platformName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalInfo(null)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              >
                ✕
              </button>
            </div>

            <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3 text-xs text-neutral-700 space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                Copied Snippet Preview:
              </span>
              <p className="line-clamp-2 text-neutral-800 italic">
                &ldquo;{modalInfo.copiedContentSummary}&rdquo;
              </p>
            </div>

            <div className="space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-600">
                Next Steps to Publish:
              </span>
              <ol className="space-y-1.5 text-xs text-neutral-700 list-decimal list-inside leading-relaxed">
                {modalInfo.steps.map((st, i) => (
                  <li key={i}>{st}</li>
                ))}
              </ol>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 text-[11px] text-blue-900">
              <strong>Notice:</strong> REBX does not automatically publish or post to {modalInfo.platformName}. You publish manually using the downloaded MP4 and copied text.
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-neutral-100">
              {isCompleted && downloadUrl && (
                <a
                  href={downloadUrl}
                  download
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition"
                >
                  Download MP4 File
                </a>
              )}
              <button
                type="button"
                onClick={() => setModalInfo(null)}
                className="ml-auto rounded-lg bg-neutral-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 transition"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
