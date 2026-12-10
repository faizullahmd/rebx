"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import type { SafeSocialMediaAccount } from "@/lib/data/social-accounts-types";
import {
  preflightPublishValidationAction,
  dispatchSocialPublishJobsAction,
  type DispatchedJobSummary,
  type PartialPublishError,
} from "@/lib/actions/social-publishing";
import type {
  PublishingPreflightReport,
  PlatformPreflightResult,
} from "@/lib/video-studio/publishing-preflight";
import {
  formatFacebookFullPost,
  formatInstagramFullCaption,
  type SocialPostsState,
  type SocialPostsSnapshot,
  type InstagramPostOption,
  type FacebookPostOption,
  type YouTubePostOption,
} from "@/lib/video-studio/schemas";

/* =====================================================================
 * Types & Interfaces
 * ===================================================================== */

export interface ProjectSummary {
  id: string;
  title: string;
  topic: string;
  category: string;
  aspectRatio: string;
  dimensions: string;
  duration: number;
  status: string;
  thumbnail: string | null;
  socialPosts?: SocialPostsState | null;
  latestRenderJob?: {
    id: string;
    status: string;
    progress: number;
    outputStorageKey?: string | null;
    createdAt: string;
  } | null;
}

interface PublishingWorkspaceTabProps {
  projects: ProjectSummary[];
  accounts: SafeSocialMediaAccount[];
  currentAdminId: number;
  onContinueToConfirmation?: (confirmationPayload: {
    project: ProjectSummary;
    renderJobId: string;
    targets: Array<{
      platform: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";
      socialAccountId: string;
      publishRequestId: string;
      content: any;
    }>;
    validationReport: PublishingPreflightReport;
  }) => void;
}

type MadeForKidsOption = "not_specified" | "yes" | "no";

interface PlatformContentState {
  instagram: {
    caption: string;
    hashtags: string[];
    tagInput: string;
  };
  facebook: {
    title: string;
    description: string;
  };
  youtube: {
    title: string;
    description: string;
    tags: string[];
    tagInput: string;
    privacyStatus: "unlisted" | "public" | "private";
    madeForKids: MadeForKidsOption;
  };
}

/* =====================================================================
 * Helpers
 * ===================================================================== */

function getAdminRenderVideoUrl(jobId: string): string {
  return `/api/admin/video-studio/render-jobs/${encodeURIComponent(jobId)}/video`;
}

function getVideoFrameAspectClass(aspectRatio: string): string {
  switch (aspectRatio) {
    case "9:16":
      return "max-w-[260px] aspect-[9/16]";
    case "1:1":
      return "max-w-[320px] aspect-square";
    case "16:9":
    default:
      return "w-full aspect-video";
  }
}

function extractAutoFillDrafts(project: ProjectSummary | null): PlatformContentState {
  const defaultState: PlatformContentState = {
    instagram: {
      caption: project ? `${project.title}\n\nProperty video walkthrough presented by REBX.` : "",
      hashtags: ["realestate", "property", "rebx"],
      tagInput: "",
    },
    facebook: {
      title: project ? project.title : "",
      description: project ? `${project.title}\n\nProperty walkthrough presented by REBX.` : "",
    },
    youtube: {
      title: project ? project.title.slice(0, 100) : "",
      description: project ? `${project.title}\n\nProperty video walkthrough presented by REBX.` : "",
      tags: ["real estate", "property", "rebx"],
      tagInput: "",
      privacyStatus: "unlisted",
      madeForKids: "not_specified",
    },
  };

  if (!project || !project.socialPosts?.current) {
    return defaultState;
  }

  const current: SocialPostsSnapshot = project.socialPosts.current;

  // Instagram Auto-Fill
  const selectedIgId = current.selectedFinal?.instagram;
  const igOption: InstagramPostOption | undefined =
    current.instagram.find((o) => o.id === selectedIgId) || current.instagram[0];

  if (igOption) {
    const fullCaption = formatInstagramFullCaption(igOption);
    defaultState.instagram.caption = fullCaption;
    defaultState.instagram.hashtags = Array.isArray(igOption.hashtags)
      ? igOption.hashtags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean)
      : [];
  }

  // Facebook Auto-Fill
  const selectedFbId = current.selectedFinal?.facebook;
  const fbOption: FacebookPostOption | undefined =
    current.facebook?.find((o) => o.id === selectedFbId) || current.facebook?.[0];

  if (fbOption) {
    defaultState.facebook.title = project.title;
    defaultState.facebook.description = formatFacebookFullPost(fbOption);
  }

  // YouTube Auto-Fill
  const selectedYtId = current.selectedFinal?.youtube;
  const ytOption: YouTubePostOption | undefined =
    current.youtube.find((o) => o.id === selectedYtId) || current.youtube[0];

  if (ytOption) {
    defaultState.youtube.title = (ytOption.title || project.title).slice(0, 100);
    defaultState.youtube.description = ytOption.description;
    defaultState.youtube.tags = Array.isArray(ytOption.tags) ? ytOption.tags : [];
  }

  return defaultState;
}

/* =====================================================================
 * Main Component: PublishingWorkspaceTab
 * ===================================================================== */

export function PublishingWorkspaceTab({
  projects,
  accounts,
  currentAdminId,
  onContinueToConfirmation,
}: PublishingWorkspaceTabProps) {
  // Only completed renders with output storage keys are valid for publishing
  const completedProjects = projects.filter(
    (p) =>
      p.status === "COMPLETED" &&
      p.latestRenderJob?.status === "COMPLETED" &&
      Boolean(p.latestRenderJob?.outputStorageKey)
  );

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    completedProjects[0]?.id || ""
  );

  const selectedProject = completedProjects.find((p) => p.id === selectedProjectId) || null;

  // Find authorized accounts connected by current admin
  const igAccount = accounts.find((a) => a.platform === "INSTAGRAM" && a.status === "CONNECTED");
  const fbAccount = accounts.find((a) => a.platform === "FACEBOOK" && a.status === "CONNECTED");
  const ytAccount = accounts.find((a) => a.platform === "YOUTUBE" && a.status === "CONNECTED");

  // Selected target platforms
  const [selectedPlatforms, setSelectedPlatforms] = useState<Record<string, boolean>>({
    INSTAGRAM: Boolean(igAccount && igAccount.connectedByAdminId === currentAdminId),
    FACEBOOK: Boolean(fbAccount && fbAccount.connectedByAdminId === currentAdminId),
    YOUTUBE: Boolean(ytAccount && ytAccount.connectedByAdminId === currentAdminId),
  });

  // Active editor tab among selected platforms
  const [activeEditorPlatform, setActiveEditorPlatform] = useState<"INSTAGRAM" | "FACEBOOK" | "YOUTUBE">(
    "INSTAGRAM"
  );

  // Platform Content State
  const [contentState, setContentState] = useState<PlatformContentState>(() =>
    extractAutoFillDrafts(selectedProject)
  );

  // Preflight and Confirmation UI State
  const [isValidating, setIsValidating] = useState<boolean>(false);
  const [validationReport, setValidationReport] = useState<PublishingPreflightReport | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [inConfirmationMode, setInConfirmationMode] = useState<boolean>(false);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [dispatchResponse, setDispatchResponse] = useState<{
    success: boolean;
    message: string;
    createdJobs: DispatchedJobSummary[];
    partialErrors: PartialPublishError[];
  } | null>(null);

  // Auto-fill content when project changes
  useEffect(() => {
    setContentState(extractAutoFillDrafts(selectedProject));
    setValidationReport(null);
    setGeneralError(null);
    setInConfirmationMode(false);
    setDispatchResponse(null);
    // Reset publish request IDs on project switch to ensure fresh request IDs for new video asset
    publishRequestIdsRef.current = {};
  }, [selectedProjectId]);

  // Request ID retention across retries (prevents generating new UUIDs on retry clicks)
  const publishRequestIdsRef = useRef<Record<string, string>>({});

  function getOrCreatePublishRequestId(platform: string): string {
    if (!publishRequestIdsRef.current[platform]) {
      publishRequestIdsRef.current[platform] = crypto.randomUUID();
    }
    return publishRequestIdsRef.current[platform];
  }

  // Toggle platform selection
  const togglePlatform = (platform: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE") => {
    setSelectedPlatforms((prev) => {
      const next = { ...prev, [platform]: !prev[platform] };
      // If toggled platform is active and being disabled, switch active editor to another enabled platform
      if (!next[platform] && activeEditorPlatform === platform) {
        const remaining = (["INSTAGRAM", "FACEBOOK", "YOUTUBE"] as const).find((p) => next[p]);
        if (remaining) setActiveEditorPlatform(remaining);
      } else if (next[platform]) {
        setActiveEditorPlatform(platform);
      }
      return next;
    });
    setValidationReport(null);
    setInConfirmationMode(false);
  };

  // Run Preflight Validation
  async function handleRunPreflight() {
    if (!selectedProject || !selectedProject.latestRenderJob) {
      setGeneralError("Please select a completed video project first.");
      return;
    }

    const targets: Array<{
      platform: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE" | "X";
      socialAccountId: string;
      content: any;
    }> = [];

    if (selectedPlatforms.INSTAGRAM && igAccount) {
      targets.push({
        platform: "INSTAGRAM",
        socialAccountId: igAccount.id,
        content: {
          caption: contentState.instagram.caption,
          tags: contentState.instagram.hashtags,
        },
      });
    }

    if (selectedPlatforms.FACEBOOK && fbAccount) {
      targets.push({
        platform: "FACEBOOK",
        socialAccountId: fbAccount.id,
        content: {
          title: contentState.facebook.title,
          description: contentState.facebook.description,
        },
      });
    }

    if (selectedPlatforms.YOUTUBE && ytAccount) {
      targets.push({
        platform: "YOUTUBE",
        socialAccountId: ytAccount.id,
        content: {
          title: contentState.youtube.title,
          description: contentState.youtube.description,
          tags: contentState.youtube.tags,
          privacyStatus: contentState.youtube.privacyStatus,
          selfDeclaredMadeForKids:
            contentState.youtube.madeForKids === "yes"
              ? true
              : contentState.youtube.madeForKids === "no"
              ? false
              : undefined,
        },
      });
    }

    if (targets.length === 0) {
      setGeneralError("Please select at least one active social platform.");
      return;
    }

    setIsValidating(true);
    setGeneralError(null);

    try {
      const res = await preflightPublishValidationAction({
        projectId: selectedProject.id,
        renderJobId: selectedProject.latestRenderJob.id,
        targets,
      });

      if (!res.success || !res.report) {
        setGeneralError(res.error || "Failed to complete preflight validation.");
      } else {
        setValidationReport(res.report);
      }
    } catch (err: any) {
      setGeneralError(err?.message || "Unexpected validation error.");
    } finally {
      setIsValidating(false);
    }
  }

  const hasSelectedPlatform = Boolean(
    selectedPlatforms.INSTAGRAM || selectedPlatforms.FACEBOOK || selectedPlatforms.YOUTUBE
  );

  const canContinueToConfirmation = Boolean(
    selectedProject &&
      selectedProject.status === "COMPLETED" &&
      selectedProject.latestRenderJob?.status === "COMPLETED" &&
      Boolean(selectedProject.latestRenderJob?.outputStorageKey) &&
      hasSelectedPlatform &&
      validationReport &&
      validationReport.overallValid &&
      !isValidating
  );

  function handleContinueToConfirmation() {
    if (!selectedProject || !selectedProject.latestRenderJob) {
      setGeneralError("A completed video project must be selected.");
      return;
    }

    if (!canContinueToConfirmation || !validationReport || !validationReport.overallValid) {
      setGeneralError("Please complete preflight validation successfully before continuing.");
      return;
    }

    const targets: Array<{
      platform: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";
      socialAccountId: string;
      publishRequestId: string;
      content: any;
    }> = [];

    if (selectedPlatforms.INSTAGRAM && igAccount) {
      targets.push({
        platform: "INSTAGRAM",
        socialAccountId: igAccount.id,
        publishRequestId: getOrCreatePublishRequestId("INSTAGRAM"),
        content: {
          caption: contentState.instagram.caption,
          tags: contentState.instagram.hashtags,
        },
      });
    }

    if (selectedPlatforms.FACEBOOK && fbAccount) {
      targets.push({
        platform: "FACEBOOK",
        socialAccountId: fbAccount.id,
        publishRequestId: getOrCreatePublishRequestId("FACEBOOK"),
        content: {
          title: contentState.facebook.title,
          description: contentState.facebook.description,
        },
      });
    }

    if (selectedPlatforms.YOUTUBE && ytAccount) {
      targets.push({
        platform: "YOUTUBE",
        socialAccountId: ytAccount.id,
        publishRequestId: getOrCreatePublishRequestId("YOUTUBE"),
        content: {
          title: contentState.youtube.title,
          description: contentState.youtube.description,
          tags: contentState.youtube.tags,
          privacyStatus: contentState.youtube.privacyStatus,
          selfDeclaredMadeForKids:
            contentState.youtube.madeForKids === "yes"
              ? true
              : contentState.youtube.madeForKids === "no"
              ? false
              : undefined,
        },
      });
    }

    if (targets.length === 0) {
      setGeneralError("Please select at least one active target platform.");
      return;
    }

    setGeneralError(null);

    if (onContinueToConfirmation) {
      onContinueToConfirmation({
        project: selectedProject,
        renderJobId: selectedProject.latestRenderJob.id,
        targets,
        validationReport,
      });
    }

    setInConfirmationMode(true);
  }

  // Helper to build dispatch targets
  function buildDispatchTargets(onlyPlatforms?: Array<"INSTAGRAM" | "FACEBOOK" | "YOUTUBE">) {
    const targets: Array<{
      platform: "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";
      socialAccountId: string;
      publishRequestId: string;
      content: any;
    }> = [];

    if (
      (!onlyPlatforms || onlyPlatforms.includes("INSTAGRAM")) &&
      selectedPlatforms.INSTAGRAM &&
      igAccount
    ) {
      targets.push({
        platform: "INSTAGRAM",
        socialAccountId: igAccount.id,
        publishRequestId: getOrCreatePublishRequestId("INSTAGRAM"),
        content: {
          caption: contentState.instagram.caption,
          tags: contentState.instagram.hashtags,
        },
      });
    }

    if (
      (!onlyPlatforms || onlyPlatforms.includes("FACEBOOK")) &&
      selectedPlatforms.FACEBOOK &&
      fbAccount
    ) {
      targets.push({
        platform: "FACEBOOK",
        socialAccountId: fbAccount.id,
        publishRequestId: getOrCreatePublishRequestId("FACEBOOK"),
        content: {
          title: contentState.facebook.title,
          description: contentState.facebook.description,
        },
      });
    }

    if (
      (!onlyPlatforms || onlyPlatforms.includes("YOUTUBE")) &&
      selectedPlatforms.YOUTUBE &&
      ytAccount
    ) {
      targets.push({
        platform: "YOUTUBE",
        socialAccountId: ytAccount.id,
        publishRequestId: getOrCreatePublishRequestId("YOUTUBE"),
        content: {
          title: contentState.youtube.title,
          description: contentState.youtube.description,
          tags: contentState.youtube.tags,
          privacyStatus: contentState.youtube.privacyStatus,
          selfDeclaredMadeForKids:
            contentState.youtube.madeForKids === "yes"
              ? true
              : contentState.youtube.madeForKids === "no"
              ? false
              : undefined,
        },
      });
    }

    return targets;
  }

  // Handle Confirm and Publish action
  async function handleConfirmAndPublish(retryOnlyFailed = false) {
    if (!selectedProject || !selectedProject.latestRenderJob) {
      setGeneralError("A completed video project must be selected.");
      return;
    }

    if (!canContinueToConfirmation || !validationReport || !validationReport.overallValid) {
      setGeneralError("Please complete preflight validation successfully before dispatching.");
      return;
    }

    let targetsToDispatch = buildDispatchTargets();
    if (
      retryOnlyFailed &&
      dispatchResponse?.partialErrors &&
      dispatchResponse.partialErrors.length > 0
    ) {
      const failedPlatforms = dispatchResponse.partialErrors.map(
        (pe) => pe.platform as "INSTAGRAM" | "FACEBOOK" | "YOUTUBE"
      );
      targetsToDispatch = buildDispatchTargets(failedPlatforms);
    }

    if (targetsToDispatch.length === 0) {
      setGeneralError("Please select at least one active target platform.");
      return;
    }

    setIsDispatching(true);
    setGeneralError(null);

    try {
      const res = await dispatchSocialPublishJobsAction({
        projectId: selectedProject.id,
        renderJobId: selectedProject.latestRenderJob.id,
        targets: targetsToDispatch,
      });

      if (retryOnlyFailed && dispatchResponse) {
        // Merge created jobs from previous attempt and current attempt
        const previousCreated = dispatchResponse.createdJobs.filter(
          (pj) => !res.createdJobs.some((cj) => cj.jobId === pj.jobId)
        );
        const combinedCreated = [...previousCreated, ...res.createdJobs];
        setDispatchResponse({
          success: combinedCreated.length > 0,
          message: res.message,
          createdJobs: combinedCreated,
          partialErrors: res.partialErrors,
        });
      } else {
        setDispatchResponse({
          success: res.success,
          message: res.message,
          createdJobs: res.createdJobs,
          partialErrors: res.partialErrors,
        });
      }
    } catch (err: any) {
      setGeneralError(err?.message || "An unexpected error occurred during publishing dispatch.");
    } finally {
      setIsDispatching(false);
    }
  }

  // Tag chip helper for Instagram and YouTube
  function addTag(platform: "instagram" | "youtube") {
    const raw = contentState[platform].tagInput.trim().replace(/^#/, "");
    if (!raw) return;

    if (platform === "instagram") {
      if (contentState.instagram.hashtags.length >= 15) return;
      if (!contentState.instagram.hashtags.includes(raw)) {
        setContentState((prev) => ({
          ...prev,
          instagram: {
            ...prev.instagram,
            hashtags: [...prev.instagram.hashtags, raw],
            tagInput: "",
          },
        }));
      }
    } else {
      if (contentState.youtube.tags.length >= 15) return;
      if (!contentState.youtube.tags.includes(raw)) {
        setContentState((prev) => ({
          ...prev,
          youtube: {
            ...prev.youtube,
            tags: [...prev.youtube.tags, raw],
            tagInput: "",
          },
        }));
      }
    }
  }

  function removeTag(platform: "instagram" | "youtube", tagToRemove: string) {
    if (platform === "instagram") {
      setContentState((prev) => ({
        ...prev,
        instagram: {
          ...prev.instagram,
          hashtags: prev.instagram.hashtags.filter((t) => t !== tagToRemove),
        },
      }));
    } else {
      setContentState((prev) => ({
        ...prev,
        youtube: {
          ...prev.youtube,
          tags: prev.youtube.tags.filter((t) => t !== tagToRemove),
        },
      }));
    }
  }

  if (inConfirmationMode && selectedProject) {
    if (dispatchResponse) {
      const allSuccessful =
        dispatchResponse.createdJobs.length > 0 && dispatchResponse.partialErrors.length === 0;
      const partialSuccess =
        dispatchResponse.createdJobs.length > 0 && dispatchResponse.partialErrors.length > 0;

      return (
        <div className="space-y-6">
          {/* Header Banner */}
          <div
            className={`rounded-xl border p-5 shadow-xs ${
              allSuccessful
                ? "border-emerald-200 bg-emerald-50/70"
                : partialSuccess
                ? "border-amber-200 bg-amber-50/70"
                : "border-red-200 bg-red-50/70"
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-md bg-neutral-900 px-2 py-0.5 text-xs font-semibold text-white">
                    Publishing Queue Results
                  </span>
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold border ${
                      allSuccessful
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : partialSuccess
                        ? "bg-amber-100 text-amber-800 border-amber-300"
                        : "bg-red-100 text-red-800 border-red-300"
                    }`}
                  >
                    {allSuccessful
                      ? "All Jobs Queued ✓"
                      : partialSuccess
                      ? "Partial Queue Encountered ⚠"
                      : "Queueing Failed ✕"}
                  </span>
                </div>
                <h2 className="mt-2 text-base font-bold text-neutral-900">
                  {dispatchResponse.message}
                </h2>
                <p className="mt-1 text-xs text-neutral-600 max-w-3xl leading-relaxed">
                  Publishing jobs have been entered into the background queue. Background workers will claim each job and perform publication asynchronously. Video is <strong>not yet published</strong> until worker processing completes.
                </p>
              </div>

              <div className="shrink-0 flex items-center gap-2">
                <Link
                  href="/admin/dashboard/video-studio?tab=history"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-neutral-800 transition"
                >
                  <span>View in Publishing History</span>
                  <span>→</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Queued Jobs List */}
          {dispatchResponse.createdJobs.length > 0 && (
            <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Successfully Queued Platform Jobs ({dispatchResponse.createdJobs.length})
              </h3>
              <div className="space-y-3">
                {dispatchResponse.createdJobs.map((job) => (
                  <div
                    key={job.jobId}
                    className="rounded-lg border border-emerald-200 bg-emerald-50/30 p-4 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-neutral-900 text-sm">
                          {job.platform === "INSTAGRAM" && "Instagram Reels"}
                          {job.platform === "FACEBOOK" && "Facebook Page"}
                          {job.platform === "YOUTUBE" && "YouTube"}
                        </span>
                        <span className="text-neutral-500">• {job.accountName}</span>
                      </div>
                      <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200">
                        Status: {job.status} (Queued)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-emerald-100 text-[11px] text-neutral-600">
                      <div>
                        <span className="font-medium text-neutral-700">Database Job ID: </span>
                        <code className="font-mono text-neutral-900">{job.jobId}</code>
                      </div>
                      <div>
                        <span className="font-medium text-neutral-700">Idempotency Request ID: </span>
                        <code className="font-mono text-blue-700">{job.publishRequestId}</code>
                      </div>
                    </div>

                    <p className="text-[11px] text-neutral-500 italic">
                      Job is waiting in queue. Background worker will claim the lease and execute upload.
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Partial Errors / Failed Platforms List */}
          {dispatchResponse.partialErrors.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-red-600">
                  Platforms with Queueing Errors ({dispatchResponse.partialErrors.length})
                </h3>
                <button
                  type="button"
                  onClick={() => handleConfirmAndPublish(true)}
                  disabled={isDispatching}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-red-700 transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isDispatching ? (
                    <>
                      <span className="h-3 w-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
                      <span>Retrying...</span>
                    </>
                  ) : (
                    <span>Retry Failed Platforms</span>
                  )}
                </button>
              </div>

              <div className="space-y-3">
                {dispatchResponse.partialErrors.map((pe, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-red-200 bg-red-50/50 p-4 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-red-900 text-sm">
                        {pe.platform}: Failed to Queue
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        Request ID retained for safe retry
                      </span>
                    </div>
                    <p className="text-red-700 font-medium">{pe.error}</p>
                    <p className="text-[11px] text-neutral-500">
                      You can retry this platform above without re-submitting already queued jobs.
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Footer */}
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs text-neutral-600">
                You can monitor live execution progress, lease timeouts, and outcome logs in Publishing History.
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const wasSuccess = Boolean(dispatchResponse?.success);
                    setInConfirmationMode(false);
                    setDispatchResponse(null);
                    // If jobs were successfully queued, reset request IDs so future publishing is a genuinely new intent
                    if (wasSuccess) {
                      publishRequestIdsRef.current = {};
                    }
                  }}
                  className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition cursor-pointer"
                >
                  ← Back to Workspace Editor
                </button>
                <Link
                  href="/admin/dashboard/video-studio?tab=history"
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-neutral-800 transition"
                >
                  View in Publishing History →
                </Link>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {/* Step 2D Preparation Header */}
        <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-md bg-neutral-900 px-2 py-0.5 text-xs font-semibold text-white">
                  Publishing Confirmation
                </span>
                <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
                  Preflight Verified ✓
                </span>
                <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 border border-blue-200">
                  Ready for Dispatch
                </span>
              </div>
              <h2 className="mt-2 text-base font-semibold text-neutral-900">
                Review & Confirm Social Publishing Payloads
              </h2>
              <p className="mt-1 text-xs text-neutral-600 max-w-3xl leading-relaxed">
                Review your prepared platform payloads, hashtags, and idempotency request identifiers before dispatch. Only explicit confirmation will initiate job queueing.
              </p>
            </div>

            <div className="shrink-0 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setInConfirmationMode(false)}
                disabled={isDispatching}
                className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition cursor-pointer disabled:opacity-50"
              >
                <span>← Back to Workspace Editor</span>
              </button>
            </div>
          </div>
        </div>

        {/* Selected Video Summary with Private Video Preview */}
        <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Confirmed Video Asset
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
            {/* Embedded Player */}
            <div className="md:col-span-5 space-y-2">
              {selectedProject.latestRenderJob?.id ? (
                <div className="rounded-lg overflow-hidden bg-black aspect-video flex items-center justify-center">
                  <video
                    src={getAdminRenderVideoUrl(selectedProject.latestRenderJob.id)}
                    controls
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : null}
              {selectedProject.latestRenderJob?.id && (
                <div className="text-right">
                  <a
                    href={getAdminRenderVideoUrl(selectedProject.latestRenderJob.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-blue-600 hover:text-blue-800 underline inline-flex items-center gap-1 font-medium"
                  >
                    <span>Open Private Video Preview</span>
                    <span>↗</span>
                  </a>
                </div>
              )}
            </div>

            {/* Video Metadata */}
            <div className="md:col-span-7 grid grid-cols-2 gap-4 bg-neutral-50 rounded-lg p-4 text-xs content-start">
              <div>
                <span className="text-neutral-500 block text-[11px]">Project Title</span>
                <span className="font-semibold text-neutral-900">{selectedProject.title}</span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[11px]">Aspect Ratio & Resolution</span>
                <span className="font-semibold text-neutral-900">
                  {selectedProject.aspectRatio} ({selectedProject.dimensions})
                </span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[11px]">Duration</span>
                <span className="font-semibold text-neutral-900">{selectedProject.duration}s</span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[11px]">Render Job Status</span>
                <span className="inline-flex items-center rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200">
                  {selectedProject.latestRenderJob?.status}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-neutral-500 block text-[11px]">Render Job ID</span>
                <code className="font-mono text-[11px] text-neutral-800 break-all">
                  {selectedProject.latestRenderJob?.id}
                </code>
              </div>
              <div className="col-span-2">
                <span className="text-neutral-500 block text-[11px]">Output Storage Key</span>
                <code className="font-mono text-[11px] text-neutral-800 break-all">
                  {selectedProject.latestRenderJob?.outputStorageKey || "Not Available"}
                </code>
              </div>
            </div>
          </div>
        </div>

        {/* Target Platforms & Payloads */}
        <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Target Channels & Prepared Payloads
          </h3>

          <div className="space-y-4">
            {selectedPlatforms.INSTAGRAM && igAccount && (
              <div className="rounded-xl border border-neutral-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600 text-[10px] font-bold text-white">
                      Ig
                    </span>
                    <span className="text-xs font-semibold text-neutral-900">
                      Instagram Reels ({igAccount.platformAccountName}{" "}
                      {igAccount.platformAccountHandle ? `@${igAccount.platformAccountHandle}` : ""})
                    </span>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 border border-emerald-200">
                    Preflight Passed ✓
                  </span>
                </div>

                <div className="rounded-lg bg-neutral-50 p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
                    <span className="text-neutral-500 text-[11px]">Idempotency Request ID (UUID):</span>
                    <code className="font-mono text-[11px] font-semibold text-blue-700">
                      {publishRequestIdsRef.current.INSTAGRAM || getOrCreatePublishRequestId("INSTAGRAM")}
                    </code>
                  </div>
                  <div>
                    <span className="text-neutral-500 text-[11px] block">Prepared Caption:</span>
                    <p className="whitespace-pre-wrap text-neutral-800 font-sans mt-1">
                      {contentState.instagram.caption}
                    </p>
                  </div>
                  {contentState.instagram.hashtags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {contentState.instagram.hashtags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center rounded bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 border border-blue-200"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {selectedPlatforms.FACEBOOK && fbAccount && (
              <div className="rounded-xl border border-neutral-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-600 text-[10px] font-bold text-white">
                      Fb
                    </span>
                    <span className="text-xs font-semibold text-neutral-900">
                      Facebook Page ({fbAccount.platformAccountName})
                    </span>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 border border-emerald-200">
                    Preflight Passed ✓
                  </span>
                </div>

                <div className="rounded-lg bg-neutral-50 p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
                    <span className="text-neutral-500 text-[11px]">Idempotency Request ID (UUID):</span>
                    <code className="font-mono text-[11px] font-semibold text-blue-700">
                      {publishRequestIdsRef.current.FACEBOOK || getOrCreatePublishRequestId("FACEBOOK")}
                    </code>
                  </div>
                  <div>
                    <span className="text-neutral-500 text-[11px] block">Video Title:</span>
                    <span className="font-medium text-neutral-900">{contentState.facebook.title}</span>
                  </div>
                  <div>
                    <span className="text-neutral-500 text-[11px] block">Description:</span>
                    <p className="whitespace-pre-wrap text-neutral-800 font-sans mt-1">
                      {contentState.facebook.description}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {selectedPlatforms.YOUTUBE && ytAccount && (
              <div className="rounded-xl border border-neutral-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-red-600 text-[10px] font-bold text-white">
                      Yt
                    </span>
                    <span className="text-xs font-semibold text-neutral-900">
                      YouTube ({ytAccount.platformAccountName})
                    </span>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 border border-emerald-200">
                    Preflight Passed ✓
                  </span>
                </div>

                <div className="rounded-lg bg-neutral-50 p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
                    <span className="text-neutral-500 text-[11px]">Idempotency Request ID (UUID):</span>
                    <code className="font-mono text-[11px] font-semibold text-blue-700">
                      {publishRequestIdsRef.current.YOUTUBE || getOrCreatePublishRequestId("YOUTUBE")}
                    </code>
                  </div>
                  <div>
                    <span className="text-neutral-500 text-[11px] block">Video Title:</span>
                    <span className="font-medium text-neutral-900">{contentState.youtube.title}</span>
                  </div>
                  <div>
                    <span className="text-neutral-500 text-[11px] block">Description:</span>
                    <p className="whitespace-pre-wrap text-neutral-800 font-sans mt-1">
                      {contentState.youtube.description}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px]">
                    <span>
                      <strong className="text-neutral-500">Privacy Status: </strong>
                      <span className="capitalize font-medium text-neutral-800">
                        {contentState.youtube.privacyStatus}
                      </span>
                    </span>
                    <span>
                      <strong className="text-neutral-500">Made for Kids: </strong>
                      <span className="font-medium text-neutral-800">
                        {contentState.youtube.madeForKids === "yes"
                          ? "Yes (Made for Kids)"
                          : contentState.youtube.madeForKids === "no"
                          ? "No (Not for Kids)"
                          : "Not Specified"}
                      </span>
                    </span>
                  </div>
                  {contentState.youtube.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {contentState.youtube.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center rounded bg-neutral-200 px-2 py-0.5 text-[10px] font-medium text-neutral-700"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* General Error Banner */}
        {generalError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
            <div className="flex items-center gap-2 font-semibold">
              <span className="text-amber-700">⚠</span>
              <span>Dispatch Outcome Uncertain or Error Occurred:</span>
            </div>
            <p className="pl-5 text-amber-800">{generalError}</p>
            <p className="pl-5 text-[11px] text-amber-700">
              Your original idempotency request IDs are preserved. If the server already created jobs before the network error, retrying will safely recover existing jobs without creating duplicates.
            </p>
          </div>
        )}

        {/* Final Confirmation and Dispatch Action */}
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="text-xs font-semibold text-neutral-800 block">
                Final Publishing Dispatch
              </span>
              <p className="text-xs text-neutral-500 mt-0.5 max-w-xl">
                Confirming will queue independent publishing jobs for your selected official brand accounts. Background workers will claim each job and perform publication asynchronously.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setInConfirmationMode(false)}
                disabled={isDispatching}
                className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition cursor-pointer disabled:opacity-50"
              >
                ← Back to Workspace Editor
              </button>

              <button
                type="button"
                onClick={() => handleConfirmAndPublish(false)}
                disabled={
                  isDispatching ||
                  !canContinueToConfirmation ||
                  !validationReport ||
                  !validationReport.overallValid
                }
                className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
              >
                {isDispatching ? (
                  <>
                    <span className="h-3 w-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
                    <span>Queueing Jobs...</span>
                  </>
                ) : generalError ? (
                  <span>Retry Dispatch (Safe Idempotency)</span>
                ) : (
                  <span>Confirm and Start Publishing</span>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Overview Banner */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center rounded-md bg-neutral-900 px-2 py-0.5 text-xs font-semibold text-white">
                Automatic Publishing Studio
              </span>
            </div>
            <h2 className="mt-1.5 text-base font-semibold text-neutral-900">
              Multi-Platform Social Video Publishing
            </h2>
            <p className="mt-1 text-xs text-neutral-600 max-w-3xl leading-relaxed">
              Select completed video renders, review and edit platform-tailored captions and metadata, verify channel preflight checks, and proceed to publishing confirmation.
            </p>
          </div>
          <div className="shrink-0 flex items-center gap-2">
            <Link
              href="/admin/dashboard/video-studio?tab=accounts"
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 transition shadow-2xs"
            >
              <span>Manage Social Accounts</span>
              <span>↗</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Main Publishing Workflow Section */}
      {completedProjects.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-12 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-neutral-400">
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
          </div>
          <h3 className="mt-4 text-sm font-semibold text-neutral-900">No Completed Video Projects Available</h3>
          <p className="mt-1 text-xs text-neutral-500 max-w-sm mx-auto">
            To start automatic publishing, at least one video project must be rendered with status COMPLETED in Video Studio.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              href="/admin/dashboard/video-studio?tab=projects"
              className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 transition"
            >
              Open Video Projects
            </Link>
            <Link
              href="/admin/dashboard/video-studio/new"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 transition"
            >
              Create New Project
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Column: Project Selector & Authenticated Video Player (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            {/* Step 1: Video Selector */}
            <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  1. Select Completed Video Render
                </h3>
                <span className="text-[11px] font-medium text-neutral-500">
                  {completedProjects.length} completed
                </span>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {completedProjects.map((p) => {
                  const isSelected = p.id === selectedProjectId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedProjectId(p.id)}
                      className={`w-full text-left rounded-lg border p-3 transition flex items-start gap-3 cursor-pointer ${
                        isSelected
                          ? "border-neutral-900 bg-neutral-50 ring-1 ring-neutral-900"
                          : "border-neutral-200 hover:bg-neutral-50/70"
                      }`}
                    >
                      <div className="h-12 w-12 rounded-md bg-neutral-900 text-white shrink-0 overflow-hidden flex items-center justify-center text-xs font-semibold">
                        {p.thumbnail ? (
                          <img src={p.thumbnail} alt={p.title} className="h-full w-full object-cover" />
                        ) : (
                          p.aspectRatio
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-neutral-900 truncate">{p.title}</p>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          {p.aspectRatio} · {p.duration ? `${p.duration}s` : "30s"} · {p.category}
                        </p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <span className="inline-flex text-[10px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                            Render COMPLETED
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Authenticated Private Video Preview Player */}
            {selectedProject && selectedProject.latestRenderJob && (
              <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-neutral-900 flex items-center gap-1.5">
                    <span>▶</span>
                    <span>Private Video Preview</span>
                  </h4>
                  <span className="text-[10px] font-medium text-neutral-500">
                    {selectedProject.dimensions}
                  </span>
                </div>

                <div className="overflow-hidden rounded-lg bg-black border border-neutral-800 flex items-center justify-center">
                  <div className={`mx-auto ${getVideoFrameAspectClass(selectedProject.aspectRatio)}`}>
                    <video
                      controls
                      playsInline
                      preload="metadata"
                      poster={selectedProject.thumbnail || undefined}
                      className="h-full w-full object-contain"
                      src={getAdminRenderVideoUrl(selectedProject.latestRenderJob.id)}
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-neutral-200 text-[11px] text-neutral-500 flex justify-between items-center">
                  <span>Project ID: <code className="font-mono text-neutral-700">{selectedProject.id}</code></span>
                  <Link
                    href={`/admin/dashboard/video-studio/${selectedProject.id}`}
                    className="font-medium text-neutral-900 hover:underline"
                  >
                    Open Editor ↗
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Target Channels, Content Editors & Dispatch (7 cols) */}
          <div className="lg:col-span-7 space-y-4">
            {/* Step 2: Channel Selection */}
            <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs space-y-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  2. Select Target Social Platforms
                </h3>
                <p className="text-xs text-neutral-500 mt-1">
                  Choose which verified official accounts will receive this publication.
                </p>
              </div>

              <div className="space-y-2.5">
                {/* Instagram Reels Toggle */}
                {(() => {
                  const isAvailable = Boolean(igAccount && igAccount.connectedByAdminId === currentAdminId);
                  const isForeignAdmin = Boolean(igAccount && igAccount.connectedByAdminId !== currentAdminId);
                  return (
                    <label
                      className={`flex items-start gap-3 rounded-lg border p-3.5 transition cursor-pointer ${
                        selectedPlatforms.INSTAGRAM
                          ? "border-neutral-900 bg-neutral-50/60 ring-1 ring-neutral-900"
                          : "border-neutral-200 hover:bg-neutral-50/40"
                      } ${!isAvailable ? "opacity-60 cursor-not-allowed bg-neutral-50/50" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedPlatforms.INSTAGRAM && isAvailable)}
                        onChange={() => isAvailable && togglePlatform("INSTAGRAM")}
                        disabled={!isAvailable}
                        className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-neutral-900">Instagram Reels</span>
                          {isAvailable ? (
                            <span className="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-medium">
                              {igAccount?.platformAccountHandle || "Connected"}
                            </span>
                          ) : isForeignAdmin ? (
                            <span className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-medium">
                              Connected by Admin #{igAccount?.connectedByAdminId}
                            </span>
                          ) : (
                            <span className="text-[10px] text-neutral-500 bg-neutral-100 px-2 py-0.5 rounded border border-neutral-200">
                              Account Not Connected
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Published directly as an official Instagram Reel via Meta Graph API container pipeline (requires 9:16 vertical video).
                        </p>
                      </div>
                    </label>
                  );
                })()}

                {/* Facebook Page Video Toggle */}
                {(() => {
                  const isAvailable = Boolean(fbAccount && fbAccount.connectedByAdminId === currentAdminId);
                  const isForeignAdmin = Boolean(fbAccount && fbAccount.connectedByAdminId !== currentAdminId);
                  return (
                    <label
                      className={`flex items-start gap-3 rounded-lg border p-3.5 transition cursor-pointer ${
                        selectedPlatforms.FACEBOOK
                          ? "border-neutral-900 bg-neutral-50/60 ring-1 ring-neutral-900"
                          : "border-neutral-200 hover:bg-neutral-50/40"
                      } ${!isAvailable ? "opacity-60 cursor-not-allowed bg-neutral-50/50" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedPlatforms.FACEBOOK && isAvailable)}
                        onChange={() => isAvailable && togglePlatform("FACEBOOK")}
                        disabled={!isAvailable}
                        className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-neutral-900">Facebook Page Video</span>
                          {isAvailable ? (
                            <span className="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-medium">
                              {fbAccount?.platformAccountName || "Connected"}
                            </span>
                          ) : isForeignAdmin ? (
                            <span className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-medium">
                              Connected by Admin #{fbAccount?.connectedByAdminId}
                            </span>
                          ) : (
                            <span className="text-[10px] text-neutral-500 bg-neutral-100 px-2 py-0.5 rounded border border-neutral-200">
                              Account Not Connected
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Chunked resumable video upload to the official REBX Facebook Page with verified permalink.
                        </p>
                      </div>
                    </label>
                  );
                })()}

                {/* YouTube Video Toggle */}
                {(() => {
                  const isAvailable = Boolean(ytAccount && ytAccount.connectedByAdminId === currentAdminId);
                  const isForeignAdmin = Boolean(ytAccount && ytAccount.connectedByAdminId !== currentAdminId);
                  return (
                    <label
                      className={`flex items-start gap-3 rounded-lg border p-3.5 transition cursor-pointer ${
                        selectedPlatforms.YOUTUBE
                          ? "border-neutral-900 bg-neutral-50/60 ring-1 ring-neutral-900"
                          : "border-neutral-200 hover:bg-neutral-50/40"
                      } ${!isAvailable ? "opacity-60 cursor-not-allowed bg-neutral-50/50" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedPlatforms.YOUTUBE && isAvailable)}
                        onChange={() => isAvailable && togglePlatform("YOUTUBE")}
                        disabled={!isAvailable}
                        className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-neutral-900">YouTube Video</span>
                          {isAvailable ? (
                            <span className="text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-medium">
                              {ytAccount?.platformAccountName || "Connected"}
                            </span>
                          ) : isForeignAdmin ? (
                            <span className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-medium">
                              Connected by Admin #{ytAccount?.connectedByAdminId}
                            </span>
                          ) : (
                            <span className="text-[10px] text-neutral-500 bg-neutral-100 px-2 py-0.5 rounded border border-neutral-200">
                              Account Not Connected
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Resumable video upload with proactive Google OAuth token refresh management.
                        </p>
                      </div>
                    </label>
                  );
                })()}

                {/* X (Twitter) - Deferred Notice */}
                <div className="flex items-start gap-3 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3.5 opacity-80">
                  <span className="mt-0.5 flex h-4 w-4 items-center justify-center text-[10px] text-neutral-400 font-bold">
                    ✕
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-neutral-600">X (Twitter)</span>
                      <span className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-medium">
                        Automatic Publishing Deferred
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      Automatic publishing to X (Twitter) is currently deferred. Manual posting with video downloads remains available in the Project Editor.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Step 3: Platform-Specific Content Editors */}
            {(!selectedPlatforms.INSTAGRAM && !selectedPlatforms.FACEBOOK && !selectedPlatforms.YOUTUBE) ? (
              <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-center text-xs text-neutral-500">
                Please select at least one social channel above to customize its content.
              </div>
            ) : (
              <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-3">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      3. Platform Content Editors
                    </h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Independent content customization tailored to each platform&apos;s limits.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setContentState(extractAutoFillDrafts(selectedProject))}
                    className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100 transition cursor-pointer"
                  >
                    <span>↻</span>
                    <span>Reset to Generated Drafts</span>
                  </button>
                </div>

                {/* Sub-Tabs for active selected platforms */}
                <div className="flex border-b border-neutral-200 gap-2">
                  {selectedPlatforms.INSTAGRAM && (
                    <button
                      type="button"
                      onClick={() => setActiveEditorPlatform("INSTAGRAM")}
                      className={`px-3 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
                        activeEditorPlatform === "INSTAGRAM"
                          ? "border-neutral-900 text-neutral-900"
                          : "border-transparent text-neutral-500 hover:text-neutral-700"
                      }`}
                    >
                      Instagram Reel
                    </button>
                  )}
                  {selectedPlatforms.FACEBOOK && (
                    <button
                      type="button"
                      onClick={() => setActiveEditorPlatform("FACEBOOK")}
                      className={`px-3 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
                        activeEditorPlatform === "FACEBOOK"
                          ? "border-neutral-900 text-neutral-900"
                          : "border-transparent text-neutral-500 hover:text-neutral-700"
                      }`}
                    >
                      Facebook Page
                    </button>
                  )}
                  {selectedPlatforms.YOUTUBE && (
                    <button
                      type="button"
                      onClick={() => setActiveEditorPlatform("YOUTUBE")}
                      className={`px-3 py-2 text-xs font-semibold border-b-2 transition cursor-pointer ${
                        activeEditorPlatform === "YOUTUBE"
                          ? "border-neutral-900 text-neutral-900"
                          : "border-transparent text-neutral-500 hover:text-neutral-700"
                      }`}
                    >
                      YouTube Video
                    </button>
                  )}
                </div>

                {/* Editor Content Area */}
                <div className="pt-2">
                  {/* Instagram Editor */}
                  {activeEditorPlatform === "INSTAGRAM" && selectedPlatforms.INSTAGRAM && (
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            Instagram Caption
                          </label>
                          <span
                            className={`text-[11px] font-mono ${
                              contentState.instagram.caption.length > 2200
                                ? "text-red-600 font-bold"
                                : "text-neutral-500"
                            }`}
                          >
                            {contentState.instagram.caption.length} / 2,200 chars
                          </span>
                        </div>
                        <textarea
                          rows={6}
                          value={contentState.instagram.caption}
                          onChange={(e) =>
                            setContentState((prev) => ({
                              ...prev,
                              instagram: { ...prev.instagram, caption: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-neutral-300 p-3 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="Write your Instagram Reel caption..."
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            Hashtags ({contentState.instagram.hashtags.length} / 15)
                          </label>
                          <span className="text-[11px] text-neutral-500">Max 15 tags</span>
                        </div>
                        <div className="flex gap-2 mb-2">
                          <input
                            type="text"
                            value={contentState.instagram.tagInput}
                            onChange={(e) =>
                              setContentState((prev) => ({
                                ...prev,
                                instagram: { ...prev.instagram, tagInput: e.target.value },
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addTag("instagram");
                              }
                            }}
                            placeholder="Add hashtag (press Enter)..."
                            className="flex-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => addTag("instagram")}
                            className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 transition cursor-pointer"
                          >
                            Add Tag
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5 min-h-[30px] p-2 rounded-lg bg-neutral-50 border border-neutral-200">
                          {contentState.instagram.hashtags.length === 0 ? (
                            <span className="text-[11px] text-neutral-400">No hashtags added yet</span>
                          ) : (
                            contentState.instagram.hashtags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-xs font-medium text-neutral-700 border border-neutral-200"
                              >
                                <span>#{tag}</span>
                                <button
                                  type="button"
                                  onClick={() => removeTag("instagram", tag)}
                                  className="text-neutral-400 hover:text-red-600 transition"
                                >
                                  ×
                                </button>
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Facebook Editor */}
                  {activeEditorPlatform === "FACEBOOK" && selectedPlatforms.FACEBOOK && (
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            Video Title
                          </label>
                          <span
                            className={`text-[11px] font-mono ${
                              contentState.facebook.title.length > 255
                                ? "text-red-600 font-bold"
                                : "text-neutral-500"
                            }`}
                          >
                            {contentState.facebook.title.length} / 255 chars
                          </span>
                        </div>
                        <input
                          type="text"
                          value={contentState.facebook.title}
                          onChange={(e) =>
                            setContentState((prev) => ({
                              ...prev,
                              facebook: { ...prev.facebook, title: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="Facebook video title..."
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            Video Description
                          </label>
                          <span
                            className={`text-[11px] font-mono ${
                              contentState.facebook.description.length > 5000
                                ? "text-red-600 font-bold"
                                : "text-neutral-500"
                            }`}
                          >
                            {contentState.facebook.description.length} / 5,000 chars
                          </span>
                        </div>
                        <textarea
                          rows={6}
                          value={contentState.facebook.description}
                          onChange={(e) =>
                            setContentState((prev) => ({
                              ...prev,
                              facebook: { ...prev.facebook, description: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-neutral-300 p-3 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="Facebook video post description..."
                        />
                      </div>
                    </div>
                  )}

                  {/* YouTube Editor */}
                  {activeEditorPlatform === "YOUTUBE" && selectedPlatforms.YOUTUBE && (
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            YouTube Video Title <span className="text-red-500">*</span>
                          </label>
                          <span
                            className={`text-[11px] font-mono ${
                              contentState.youtube.title.length > 100
                                ? "text-red-600 font-bold"
                                : "text-neutral-500"
                            }`}
                          >
                            {contentState.youtube.title.length} / 100 chars
                          </span>
                        </div>
                        <input
                          type="text"
                          value={contentState.youtube.title}
                          onChange={(e) =>
                            setContentState((prev) => ({
                              ...prev,
                              youtube: { ...prev.youtube, title: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="YouTube video title (required)..."
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            Video Description
                          </label>
                          <span
                            className={`text-[11px] font-mono ${
                              contentState.youtube.description.length > 5000
                                ? "text-red-600 font-bold"
                                : "text-neutral-500"
                            }`}
                          >
                            {contentState.youtube.description.length} / 5,000 chars
                          </span>
                        </div>
                        <textarea
                          rows={6}
                          value={contentState.youtube.description}
                          onChange={(e) =>
                            setContentState((prev) => ({
                              ...prev,
                              youtube: { ...prev.youtube, description: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-neutral-300 p-3 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          placeholder="YouTube description with property specifications, links, and details..."
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {/* Privacy Status */}
                        <div>
                          <label className="block text-xs font-semibold text-neutral-800 mb-1">
                            Privacy Status
                          </label>
                          <select
                            value={contentState.youtube.privacyStatus}
                            onChange={(e) =>
                              setContentState((prev) => ({
                                ...prev,
                                youtube: {
                                  ...prev.youtube,
                                  privacyStatus: e.target.value as "unlisted" | "public" | "private",
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none cursor-pointer"
                          >
                            <option value="unlisted">Unlisted (Anyone with link)</option>
                            <option value="public">Public (Searchable by everyone)</option>
                            <option value="private">Private (Only channel managers)</option>
                          </select>
                        </div>

                        {/* Made for Kids Declaration */}
                        <div>
                          <label className="block text-xs font-semibold text-neutral-800 mb-1">
                            Audience Setting (Made for Kids)
                          </label>
                          <select
                            value={contentState.youtube.madeForKids}
                            onChange={(e) =>
                              setContentState((prev) => ({
                                ...prev,
                                youtube: {
                                  ...prev.youtube,
                                  madeForKids: e.target.value as MadeForKidsOption,
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none cursor-pointer"
                          >
                            <option value="not_specified">Not specified (Omit property)</option>
                            <option value="no">No — Not Made for Kids</option>
                            <option value="yes">Yes — Made for Kids</option>
                          </select>
                        </div>
                      </div>

                      {/* YouTube Tags */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-semibold text-neutral-800">
                            Tags ({contentState.youtube.tags.length} / 15)
                          </label>
                          <span
                            className={`text-[11px] font-mono ${
                              contentState.youtube.tags.join(",").length > 500
                                ? "text-red-600 font-bold"
                                : "text-neutral-500"
                            }`}
                          >
                            {contentState.youtube.tags.join(",").length} / 500 total chars
                          </span>
                        </div>
                        <div className="flex gap-2 mb-2">
                          <input
                            type="text"
                            value={contentState.youtube.tagInput}
                            onChange={(e) =>
                              setContentState((prev) => ({
                                ...prev,
                                youtube: { ...prev.youtube, tagInput: e.target.value },
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addTag("youtube");
                              }
                            }}
                            placeholder="Add tag (press Enter)..."
                            className="flex-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => addTag("youtube")}
                            className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 transition cursor-pointer"
                          >
                            Add Tag
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5 min-h-[30px] p-2 rounded-lg bg-neutral-50 border border-neutral-200">
                          {contentState.youtube.tags.length === 0 ? (
                            <span className="text-[11px] text-neutral-400">No tags added yet</span>
                          ) : (
                            contentState.youtube.tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-xs font-medium text-neutral-700 border border-neutral-200"
                              >
                                <span>{tag}</span>
                                <button
                                  type="button"
                                  onClick={() => removeTag("youtube", tag)}
                                  className="text-neutral-400 hover:text-red-600 transition"
                                >
                                  ×
                                </button>
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Validation Feedback & Warnings Banner */}
            {validationReport && (
              <div
                className={`rounded-xl border p-4 text-xs space-y-2.5 ${
                  validationReport.overallValid
                    ? "border-emerald-200 bg-emerald-50/50"
                    : "border-red-200 bg-red-50/50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold flex items-center gap-1.5">
                    {validationReport.overallValid ? (
                      <span className="text-emerald-700 font-bold">✓ Preflight Validation Passed</span>
                    ) : (
                      <span className="text-red-700 font-bold">⚠ Preflight Validation Issues Found</span>
                    )}
                  </span>
                  <span className="text-[10px] text-neutral-500">Live Server Report</span>
                </div>

                {/* Video Asset Validation */}
                {!validationReport.video.valid && (
                  <div className="text-red-700 font-medium">
                    Video Error: {validationReport.video.errors.join("; ")}
                  </div>
                )}

                {/* Per-Platform Results */}
                {Object.entries(validationReport.targets).map(([key, reportVal]) => {
                  const report = reportVal as PlatformPreflightResult;
                  if (report.valid && report.warnings.length === 0) return null;
                  return (
                    <div key={key} className="space-y-1 pt-1 border-t border-neutral-200/60">
                      <div className="font-semibold text-neutral-800">{report.platform}:</div>
                      {report.errors.map((err: string, i: number) => (
                        <p key={i} className="text-red-600 pl-2">
                          • {err}
                        </p>
                      ))}
                      {report.warnings.map((warn: string, i: number) => (
                        <p key={i} className="text-amber-700 pl-2">
                          • {warn}
                        </p>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {/* General Error Alert */}
            {generalError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 flex items-start gap-2">
                <span className="font-bold">Error:</span>
                <span>{generalError}</span>
              </div>
            )}

            {/* Step 4: Preflight & Confirmation Controls */}
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs text-neutral-600">
                    Selected Channels:{" "}
                    <strong>
                      {[
                        selectedPlatforms.INSTAGRAM && "Instagram",
                        selectedPlatforms.FACEBOOK && "Facebook",
                        selectedPlatforms.YOUTUBE && "YouTube",
                      ]
                        .filter(Boolean)
                        .join(", ") || "None"}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunPreflight}
                    disabled={
                      isValidating ||
                      !selectedProject ||
                      (!selectedPlatforms.INSTAGRAM &&
                        !selectedPlatforms.FACEBOOK &&
                        !selectedPlatforms.YOUTUBE)
                    }
                    className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isValidating ? "Validating..." : "Run Preflight Check"}
                  </button>

                  <button
                    type="button"
                    onClick={handleContinueToConfirmation}
                    disabled={!canContinueToConfirmation}
                    className="rounded-lg bg-neutral-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                  >
                    <span>Continue to Publishing Confirmation</span>
                    <span>→</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default PublishingWorkspaceTab;
